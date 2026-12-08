# Kontroll KA – omgång 1, filerna A_*, C_*, U_*

Kontrollerat mot loggen `rattningar_v52.csv` (omgång 1, gammalt och nytt värde) och mot källtexterna i `att/`, `kat/T24A7_att.txt`, `sfs/` och PDF-bilderna, där tryckets gråmarkering och kolumner behövde ses. Konflikter är sökta i `v52b/sheets/`. Inga filer är ändrade, bara den här rapporten och `KA.tsv`.

## Antal ändringar kontrollerade

| Fil | Ändringar | Grupper | Hur | FEL/OSÄKER-rader i KA.tsv |
|---|---|---|---|---|
| A_01 | 202 (129 rättelse, 73 märkning) | 1 (313-beslutet) | alla lästa som diff | 0 |
| A_02 | 353 | 1 (Z02-beslutet) | alla lästa som diff; utfallskolumner kontrollerade för bedömningsraderna | 4 FEL, 3 OSÄKER |
| A_03 | 27 | 1 (Z13S 217) | alla | 0 |
| A_04 | 33 | 1 (Z09F/G 40 dagar) | alla, datum räknade om | 5 FEL |
| A_05 | 185 | 1 (F314, D10) | alla; sidorna kontrollerade | 1 grupprad (59 celler, sidfel) |
| A_06–A_08 | 23 | 3 (Z04A, E88/DGI, E37/Z18) | alla | 0 |
| A_09 | 147 | 1 (grå 240/251) | alla; gråmarkering kontrollerad i PDF s. 125–126 | 1 grupprad (sidfel) |
| A_10 | 1 704 | 1 (ID-suffix -ED och grenmärkning S17/S19) | alla maskinellt: ID unika, 568+568 | 0 |
| A_11–A_13 | 19 | 6 | alla; EU 2026/855 tabell IV och III.2 jämförda ordagrant | 0 |
| A_14 | 199 | 10 | alla distinkta; 83 Testfil maskinellt mot sökvägen | 0 |
| A_15 | 62 | 2 | alla | 4 FEL, 1 OSÄKER |
| C_01–C_05 | 65 | 40 | alla; T 24.A r7-sidorna kontrollerade | 1 FEL (sidfel) |
| U_01 | 147 | 75 | alla; tryckt kolumnordning kontrollerad i PDF s. 122 | 1 FEL (65 celler), 1 OSÄKER |
| U_02 | 17 (ny rad) | 17 | stickprov mot §5.3 s. 108 | 0 |
| U_03 | 120 (ifyllt) | 2 | stickprov | 0 |
| U_04 | 548 (ifyllt) | 204 | stickprov: position, status och sida (s. 72, 85, 99) | 0 |
| U_05 | 173 (ifyllt) | 3 | stickprov | 0 |
| U_06 | 4 | 1 | alla (s. 113 för 312/313 bekräftad) | 0 |
| **Summa** | **4 028** | **cirka 370** | | **22 rader i KA.tsv (17 FEL, 5 OSÄKER), täcker cirka 150 celler** |

## De viktigaste felen

1. **A_04: räknefel i Z09F/G-exemplen.** Fem celler blir fel: PRODAT 217 fältfacit F254, F255, F260 och F261 samt Bygg- och acceptansvillkor v15 I23. Regeln "den senare av mottagningsdag + 40 och F216" är rätt. Men exemplet 2026-12-04 + 40 = 2027-01-13 är senare än 2026-12-31 och 2027-01-01. Ändå anges 157-datumet som resultat, och I23 kallar 2027-01-13 "tidigare".
2. **A_02: bedömningar som inte stämmer med provens utfall.**
   - PRODAT beslutsprov U59 säger "Positiv APERAK ERC100 planeras". Raden visar manual_review och bara CONTRL. Det gamla, riktiga värdet har förstörts.
   - Z04D G10 skyller avvikelsen på L641Q. L641Q är giltig enligt rad 7.
   - PRODAT 217 fältfacit H148 och H170 står kvar som "Stämmer", fast komponenten avvisar L917/Z02 med 42/242. §1.7 s. 10 säger att den kombinationen inte ska ge negativ APERAK.
3. **A_15 säger emot C_04.** Versionsval G26–G29 säger att U3 och /3277 saknas i Källregister. C_04 lägger till just U3_SV, U3_EN och SVK_XML i samma omgång.
4. **U_01: härledda fältnamn i en kolumn för trycket.** 65 celler i kolumn F, "Tryckt källkolumn 3", får fältnamn som inte står på den tryckta raden. Flytten av kontrollvärdena till kolumn G är riktig.
5. **Fel sidor** (sakinnehållet är rätt):
   - "§3.3 s. 95" ska vara s. 96 i 59 celler (A_05).
   - "Bilaga 4 s. 121" för grå 240/251 ska vara s. 125/126. S. 121 är bara regeln (A_09).
   - A.4.5 står på s. 52, inte s. 53 (C_05 N43).

## Beslut i v52 som följs (inga avsteg funna)

Följande beslut följs i de kontrollerade filerna:
- 313 utelämnad ger ingen avvisning (T7 §2.2 s. 18 och P Bil. 4 s. 122 bekräftade).
- Mottagen Z02 avvisas inte (Bil. 4 s. 123, §1.7 s. 8 och s. 10 bekräftade).
- Z13S 217 godtar Z03/Z04 (exemplet s. 139 bekräftat; modellen s. 33 är en bild som inte gick att läsa som text).
- F314 ger BGM 27 + ERC 42/314.
- Z04A tas alltid emot.
- E88 till DGI avvisas inte (U §3.6.11 s. 41 och Bil. 1 s. 126).
- E37 sänds inte i Z18.
- Grå fält kontrolleras inte.
- S17/S19-datumen.
- 235/236 "om möjligt" (s. 23, 120 och 126).

## Inte hunnet eller begränsat

- **U_03, U_04 och U_05** (841 ifyllda celler) är bara stickprovade, cirka 10 rader. Det räcker enligt briefen för typen ifyllt, men alla 204 grupper i U_04 är inte gåtts igenom en och en.
- **U_02** (17 nya rader): bara format och fältkod jämförda med §5.3 s. 108, inte varje kolumn.
- **Bild-sidor:** P27-modellen s. 33 och Z18-modellen s. 36 kunde inte verifieras som text, bara mot de fattade besluten.
- **Sidor i Handboken 26B** (s. 96, 106, 193) och **TGT/AGT** (testflaggor) gick inte att kontrollera, eftersom textfilen saknar sidfötter. Citaten finns i texten.
- **Mindre punkt utan rad i KA.tsv:** Gridex nuläge D8 ("regler") nämner de 231 kontrakten, vilket hör till D9.
