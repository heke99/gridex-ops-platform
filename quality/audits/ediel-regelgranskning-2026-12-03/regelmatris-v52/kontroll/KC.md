# Kontroll KC — omgång 2 (andringar2: L, R1, R2, R3)

Kontrollant: KC. Inga ändringar gjorda i Excel, i ändringsfilerna eller i repot.
Underlag: `andringar2/*.tsv`, loggen `rattningar_v52.csv` (Omgång = 2; alla 16 016 loggrader matchade ändringsfilerna 1:1), exporten `v52b/sheets/`, källtexterna i `att/`, `kat/T24A7_att.txt`, `new5/eifs.txt`, PDF-bilder (P 26.A r4 s. 23, 40, 121–127; P 27.A r1 s. 126–127) och `Tidsserieprodukter_20260928.xls`.
Felrader: `kontroll/KC.tsv` (892 rader: 878 FEL, 14 OSÄKER).

## Antal kontrollerade ändringar per fil

| Fil | Ändringar | Distinkta grupper | FEL | OSÄKER |
|---|---:|---:|---:|---:|
| L_01 | 332 | 64 | 0 | 0 |
| L_02 | 7 | 7 | 2 | 0 |
| L_03 | 8 578 | 173 | 7* | 0 |
| L_04 | 2 529 | 300 | 47 | 0 |
| L_05 | 314 | 98 | 0 | 0 |
| R1_01 | 418 | 151 | 56 | 8 |
| R1_02 | 34 | 9 | 0 | 2 |
| R1_03 | 15 | 11 | 0 | 4 |
| R2_01 | 985 | 70 | 64 | 0 |
| R2_02 | 1 440 | 102 | 59 | 0 |
| R2_03 | 78 | 18 | 1 | 0 |
| R2_04 | 136 | 14 | 0 | 0 |
| R2_05 | 122 | 49 | 13 | 0 |
| R3_01 | 63 | 4 | 0 | 0 |
| R3_02 | 4 | 4 | 0 | 0 |
| R3_03 | 589 | 86 | 591** | 0 |
| R3_04 | 372 | 10 | 38** | 0 |
| **Summa** | **16 016** | **1 170** | **878** | **14** |

\* Saknad följdändring i Fältuppslag, inte fel i L_03:s egna celler.
\*\* 589 + 38 rader avser saknad synk i Fältuppslag. Bara 2 rader (R3_03) är fel i ändringen själv.

Grupperna bildades på (kolumn, nytt värde med fältkoder normaliserade, källa). Utfallet för en grupp gäller alla celler i gruppen.

## Viktigaste fynd

1. **Fältuppslag är inte synkat med R3 (627 celler, FEL).** R3_03 (589) och R3_04 (38) fyllde i eller rättade `PRODAT per undertyp` kolumn Mottagningsbeslut. Motsvarande Fältuppslag-rader (Detaljrad-länken K → basraden) har kvar den gamla texten i J (Beslut vid fel), oftast den generiska "Kontrollera fältformat, värde och berörd nivå …". Hittat i stickprovet och sedan bekräftat för samtliga länkade rader. Samma brist finns för 7 gasrader (F240, PRODAT 16B gas särregler) efter L_03. L_03:s egna 1 600 synkade rader (PRODAT per undertyp och 27A) stämmer.
2. **Påhittade regel-ID (35 celler, FEL).** R2_01/R2_02 använder `T-UNA` (18) och `T-UNB-ROUTE` (9). De finns inte i någon regelflik, bara som `V31-AK-T-UNA` och liknande. `Z13S/Z14S/Z15S/Z18S-F-228` (8) finns inte heller; Marknadsfält energidelning har bara F-227.
3. **Felaktig premiss i en ÖPPEN FRÅGA (R3_03, 2 celler).** Elanvändare i Z14V/Z14VH: frågan påstår att "§2.2 anger R". §2.2 s. 23 anger D för Z14, med noteringen "anges i Z14, utom i Z14N". Det stämmer med Bilaga 4 s. 125, så det finns ingen motsägelse. Själva utfallet (ingen avvisning) är riktigt.
4. **Fel märkning (R2_02, 9 celler).** Märkningen säger "Lokalt utfall är manuell granskning", men raden visar "lokalt rejected". I 3 av raderna är förväntad kvittens positiv, så det lokala utfallet avviker.
5. **Z04A rad 35 (R1_03, OSÄKER).** G35 fick en ny mening om Z25-varianter ("ERC 42/A904 260") utan källa på en ren Z04A-rad. H35/I35 (A204/ERC) står tomma, medan rad 13 med samma beslut fick 34/100.
6. **Odefinierade kortkoder (12 rader, OSÄKER, 72 celler).** R1:s märkningar hänvisar till "regeln R311/R314/R41/R42/RGRA/RZ02". Koderna är definierade bara i `tackning2_R1.tsv`, inte i arbetsboken.
7. **Sidhänvisningar (150 cellvärden, plus källkolumnen i 48 rader; FEL, sakinnehållet är riktigt):**
   - P §3.5 "s. 104" ska vara s. 105, och §3.3 "s. 91" (A204) ska vara s. 92 (R1, 56 celler).
   - "§2.4.1 s.36" ska vara s. 37 (gas, 21 celler).
   - "Bilaga 4 s.121" för 312/E2SE5A och för giltiga koder i 202 ska vara s. 122 (9 + 13 celler).
   - T 24.A "s.12" för CONTRL-kontrollistan ska vara s. 13 (27 celler).
   - "§2.6 s. 78" för SG16/RFF-ärendereferens ska vara s. 78 och 80 (Segmentstruktur N71, Fältuppslag I7948).
   - Handboken §11.3 "s. 202" ska vara s. 201 (bara i källkolumnen, 47 rader i L_04).
   - "§3.3 s.92 ERC 42" ska vara s. 93 (bara i källkolumnen, R2_03).
   - Att positiv APERAK inte behöver sändas vid NA står i §2.6 s. 44, inte i Bil. 4 s. 122 (22 celler).

## Kontrollerat och riktigt

- **Grå fält (L_03, 8 578 celler).** Kontrollerat mot bilderna av Bilaga 4 s. 121–127, både i 26.A r4 och 27.A r1. De grå raderna är 204, 301, 315, 258, 212, 249, 303, 215, 219, 225, 308, 240, 229, 230, 316, 237, gruppen Fakturamottagare samt 250, 251, 252, 253, 317 och 318. 235/236 är vita.
  - Alla ändrade celler gäller grå fält, och inget vitt fält har ändrats.
  - Datumfälten 212 och 249 har kvar formatkontrollen ("Samtliga datum bör kontrolleras", s. 121).
  - I 27.A har 253/317 flyttat till s. 127, men eftersom cellerna hänvisar till s. 121 påverkas de inte.
  - Bortplockat innehåll gällde förekomst- och innehållskontroll av grå fält, vilket följer beslutet.
- **SG16 (L_02).** Diagrammet på §2.5 s. 40 visar "SG. 16 D 10, RFF M 1". Det stämmer med ändringen R → D och med formatet 10. Fält 226 är R i alla 13 typer (s. 23). Inga andra flikar i v52b säger något annat (D10 överallt).
- **Fältuppslag mot basraden (L_01: 332 av 332).** Alla motsvarar basraden. Stickprov på var tjugonde Fältuppslag-rad (680 rader, 2 968 fältvärden): 2 884 är identiska. 66 skillnader gäller XSD-flikar där "Krav" är Min…Max och är riktiga. 18 är samma brist som fynd 1.
- **Fristkolumner (L_04).** Fristerna i Handboken 26B §10.2.1 (s. 192–194) och EIFS 2025:1 1 kap. 4 § och 11 kap. 6–13 § stämmer ordagrant. Z09F/G följer beslutet om 40 dagar eller ett senare F216.
- **Tidsserieprodukt (L_05).** Alla 99 påståenden av typen "Kolumn X = fält för produkterna … (n av N)" har räknats om mot xls-filen och stämmer. Kolumnbokstäverna stämmer. E30, S02, S05 och S07 saknas i produktlistan.
- **Kvittenser (R1, R2, R3).**
  - BGM 34/27 enligt §3.5 s. 100.
  - ERC 40/41/42 och A903-koderna (s. 93–94) samt A904/A905 (s. 95) stämmer.
  - Fel i 314 ger 27 + 42/314 (D10). 313 utelämnad eller NA ger ingen avvisning. Felaktig 311 avvisas inte, och svaret anger rätt 0026.
  - E37 används inte i Z18. Z13S godtar Z03/Z04. Z04A tas alltid emot. Mottagen Z02 avvisas inte.
  - S17 gäller 2027-01-01–03-31 och S19 från 2027-04-01. Övergången E2SE6A→E2SE7A är två veckor.
  - UTILTS: APERAK 312/313 plus UTILTS-ERR (E87, E98 och E29 på s. 130–132).
  - Alla dessa följer källorna och v52-besluten. Jag hittade inga motsägelser mellan flikarna.
- **R3_01/R3_02.** Sidintervallen i P (s. 88–107), U (s. 101–130) och T stämmer. AI-listan stämmer också (s. 6 §2 och fältordningen i §3.1 s. 8).

## Inte hunnet eller inte gjort

- Förväntad kvittens i R2 är kontrollerad per grupp (48 grupper) och mot reglerna. Jag har inte prövat varje provrads indata separat mot sitt ERC/A904 (1 007 celler), utöver kontrollen av S17/S19-regimen och märkningarna.
- Märkningarna i R1 (Bedömning) är kontrollerade mot utfallskolumnerna per mönster, inte cell för cell.
- `oppna2_R2.tsv` har samma sidfel (s.36, s.121, s.12). Den filen ingår inte i matrisen och är inte rättad i KC.tsv.
- Grå markering i 27.A är kontrollerad med bild bara för s. 126–127. För s. 122–125 jämfördes texten med 26.A och visade samma rader.
