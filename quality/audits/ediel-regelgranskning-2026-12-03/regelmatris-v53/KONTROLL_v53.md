# Kontroll av regelmatris v53

**Fil:** `Ediel_regelmatris_Gridex_OPS_v53.xlsx` efter omgång 7, SHA-256 `ac0e15c329fbc86add0d81b5a1720b95de8bb3d8c7007a325c5333da3bf86650`.
**Efter omgång 6:** SHA-256 `dc892a83ae885ff286803d5fd44f5bcd6affb99723861999cc1bfba966654a5c`.
**Bygger på** v52, SHA-256 `20f48be68c703704ade80b60f722ef7ee8712818fbf4cdb715f50dda89fac250`. v52 är inte ändrad.

Övriga filer efter omgång 7: `rattningar_v53.csv` `b33db6c6148553aac92301ac2a2d641c56ea94a3332602b3c0edcbf7e3e4395f`, `oppna_fragor_v53.csv` `9f6410a6d46874953e48b98f2dac443cabae5257e57c07e22403239322d5ed35`, `../beslut/BESLUTSTABELL_v53.tsv` `757ef9405b23178079d67ecbb313136b2847a6cd61c6b5d26994e2a1a47635b0`.

## Omgång 7 (2026-12-05): svaren på de 38 frågorna

Underlag: `../beslut/kontroll_svar_38.tsv`, `../beslut/granskning_svar_38.md`, `../beslut/kontroll_svar_v4_38v2.md`, svaren `../beslut/svar_38_fragor_2026-12-05_v2.md` och `../beslut/svar_2026-12-05_v4.md`, och `../beslut/BREV_slutliga_fragor.md`. Beslutstabellen har 152 poster: 111 beslutade och 41 tillfälliga driftval. Tre verifieringsfall är nya: VF-12 (S03 med fel skede), VF-13 (UNA saknas) och VF-14 (löpnummer 314).

Ändringsloggen för omgång 7 har 1 149 rader (kolumnen Omgång = 7). Totalt har `rattningar_v53.csv` och fliken Rättningar v53 36 714 rader för omgång 1–7, och omgång 1–6 är oförändrade.

| Tema | Ändringar | Innehåll |
|---|---:|---|
| Stängda frågor | 990 | "ÖPPEN FRÅGA" för Svk3 (434 celler), Ei2 (421), Svk13 (80), Svk7 (14), Svk35 (4) och Svk18 (2) är ersatt med "Beslut 2026-12-05 (ID, härlett): …" och den härledda regeln. Dessutom 35 celler där 314-koden kallades "tolkning D10" eller "vårt val". För Ei2 har kolumnen Helgflytt bytts från "nej tills vidare" till "ja, när sista dagen för en åtgärd infaller på lördag, söndag eller helgdag". |
| Ändrat driftval i öppna frågor | 51 | Svk1 (15 celler: PRODAT-koden härledd, frågan gäller bara UTILTS), Svk4 (9: Z01 utan 313 avvisas inte), Svk33 (18: saknad UNA med Ediels tecken ger 0083=4), Svk22 (1: CONTRL-nivån) och Q-D-03 (8 rader för EIFS 11 kap. 17 §: "Enligt källa (Q-D-03)", Online Service). |
| S03 med fel skede (E17) | 3 | Exakt APERAK i Fält E31 S03 S04 och E74 (U25, U169) och i Kvittensregler UTILTS aggregat (E76). |
| Fliken Beslut 2026-12-05 | 104 | 101 ändrade celler i 46 rader och 3 nya rader (VF-12–VF-14). |
| Flikregister | 1 | Datarader för Beslut 2026-12-05: 152. |

Svk8, Svk20, Svk24 och Ei6 hade ingen märkt cell. Regeln för Svk20 stod redan i matrisen (Z04 sänds, Z03 godtas i Z13S, Z04 och 15:806 i Z14S). Där ändrades bara fliken Beslut 2026-12-05.

### Maskinella kontroller efter omgång 7 (jämfört med v53 efter omgång 6)

| Kontroll | Utfall |
|---|---|
| Ändrade celler som saknas i ändringsloggen | 0 av 1 161 |
| Förlorade hyperlänkar | 0 |
| Interna länkar till en flik som inte finns | 0 av 21 477 |
| Rader utanför sin Excel-tabell | 0 |
| Nya dubbla ID | 0 |
| Ändrad tryckt R/D/O-status | 0 |
| "ÖPPEN FRÅGA" utan ID, eller för en fråga med status BESLUTAT | 0 |
| ID i matrisen som saknas i `oppna_fragor_v53.csv` | 0 |
| `oppna_fragor_v53.csv` mot brevet | 30 rader, exakt brevets 30 frågor (24 Svk, 3 Ei, 3 jurist), var och en med tabell-ID och brevnummer |
| Gamla mönster i slutkontroll.py | "E2SE5A som giltig": 2 (källcitat, oförändrat). "313 avvisas": 105 mot 113 efter omgång 6; omgång 7 gav ingen ny träff. |

### Kvarvarande ÖPPEN FRÅGA efter omgång 7 (celler per ID)

Svk31 92 · Svk9 88 · Q-D-03 51 · Svk4 36 · Svk33 18 · Svk1 15 · Svk14 9 · Svk5 8 · Svk34 6 · J2 6 · Svk27 6 · Svk30 4 · Svk16 3 · Svk21 3 · Svk36 2 · Svk32 2 · Ei3 1 · Svk22 1. Summa 351 celler.

Tolv av de 30 öppna ID har ingen märkt cell: Svk10, Svk15, Svk19, Svk24, Svk25, Svk29, Svk37, Svk38, Ei1, Ei5, J1 och J3. De står i fliken Beslut 2026-12-05. Svk29 har status Beslutat för regeln om E50/E87; den öppna brevfrågan Svk 24 gäller bara TGT-testdatan.

### Inte infört i omgång 7

- Mottagna UTILTS utan 313 (27 celler märkta Svk4) är oförändrade. Brevfrågan Svk 2 gäller bara PRODAT, och U §3.9 s. 72 avgör UTILTS.
- Kolumner med observerat utfall i lokala fältprov och historikflikar är inte omskrivna.
- Svk5: kontrollen av fält 260 mot sistahandsområdet (kontroll_svar_38.tsv Svk 4) ingick inte i uppdraget.

## Omgång 6

### Ändringar

Omgång 6 för in den slutliga beslutstabellen (`../beslut/BESLUTSTABELL_v53.tsv`, 149 poster). Ändringsloggen innehåller 1 615 ändringar. Varje ändring har källan "Beslutstabell v53 <ID>; <källa>". Loggen finns i fliken **Rättningar v53**, som hette Rättningar v52. Namnbytet bryter ingen länk, eftersom ingen cell eller länk pekade på fliken. Samma logg finns i `rattningar_v53.csv`, där kolumnen Omgång anger omgång 1–6 och totalt 35 565 rader finns. Omgång 1–5 är identiska med `rattningar_v52.csv`.

| Tema | Ändringar | Innehåll |
|---|---:|---|
| a. Märkningar | 1 318 | Alla 911 celler i v52 som var märkta "ÖPPEN FRÅGA" eller "Eget beslut — avviker". Dessutom 407 celler med "öppen fråga" i gemener eller "Öppen fråga Qnn". En stängd fråga märks nu "Beslut 2026-12-05 (ID)" eller "Enligt källa (ID)". En öppen fråga märks "ÖPPEN FRÅGA (ID, till Svk/Ei/jurist). Tills vidare: …". |
| b. Beteendeändringar | 140 | Z04A till och med 2027-06-30 (Svk5). Mottagen Z18 och E37 (E30). DTM+164 med 0000 i normaltid (E19). 530a i E30 och S07 (Svk28). Negativ S02-prognos (Svk31). Intern bevakning (D14). Sexårskravet gäller nätföretaget (J2). Återtag före original (E9). Omsändning (D12). Exakt 50 MW (Svk16). 21-dagarsstart (Svk18). Ombudets adress (Svk35). |
| c. Ny flik **Beslut 2026-12-05** | 151 | 149 rader med ID, Status, Regel, Källa, Testkrav och Kvar att fråga. En ny rad i Flikregister. Start här B2 ändrad till "version 53". |
| d. Verksamhetsbeslut 1a1–1a6 | 6 | Nya rader i Byggansvar i Gridex (1a1, 1a3, 1a4, 1a5) och i EDI avtal och aktörsbevis (1a2, 1a6). |

Fliken Beslut 2026-12-05 skapades med ett förberedande skript, eftersom apply.py inte kan skapa flikar. Skriptet lade bara till rubriker och tabellhuvud, och raderna lades in med ADDROW. Arbetsfilerna och generatorn finns i omgångens arbetskatalog (`andringar6/README_6.md`).

### Maskinella kontroller på hela v53 (omgång 6)

| Kontroll | Utfall |
|---|---|
| Ändrade celler jämfört med v52 som saknas i ändringsloggen | 0 av 1 510 |
| Förlorade hyperlänkar jämfört med v52 | 0 |
| Interna länkar till en flik som inte finns | 0 av 21 477 |
| Rader utanför sin Excel-tabell | 0 |
| Nya dubbla ID jämfört med v52 | 0 |
| Ändrad tryckt R/D/O-status | 0 celler. Tabellen ändrar ingen tryckt status. |
| "ÖPPEN FRÅGA" utan ID, eller för en fråga med status BESLUTAT | 0 |
| "Eget beslut — avviker" som finns kvar | 0 |
| Gamla mönster i slutkontroll.py | "E2SE5A som giltig": 2, samma som v52 (källcitat). "313 avvisas": 113 mot 103 i v52. Ökningen kommer från texten "utelämnad 313 avvisas inte" och från beslutstabellens egen text i den nya fliken, så den är falsk positiv. |

### Kvarvarande ÖPPEN FRÅGA efter omgång 6 (celler per ID)

Svk3 434 · Ei2 421 · Svk31 92 · Svk9 88 · Svk13 80 · Q-D-03 59 · Svk4 36 · Svk33 18 · Svk1 15 · Svk7 14 · Svk14 9 · Svk5 8 · Svk34 6 · J2 6 · Svk27 6 · Svk35 4 · Svk30 4 · Svk16 3 · Svk21 3 · Svk36 2 · Svk32 2 · Svk18 2 · Ei3 1.

Alla ID som är märkta i matrisen finns i `oppna_fragor_v53.csv`. Femton ID i listan har ingen märkt cell, eftersom v52 inte märkte dem: Svk8, Svk10, Svk15, Svk19, Svk20, Svk22, Svk24, Svk25, Svk29, Svk37, Svk38, Ei1, Ei5, J1 och J3. De finns i fliken Beslut 2026-12-05.

### Vad som återstod efter omgång 6

- Historikflikar och kolumner med observerat utfall eller fysiska byggprov är inte omskrivna. Till exempel ligger `DTM+164:…2300` kvar i Lokala byggprov energidelning.
- Beteendeändringarna söktes fram med sökmönster. För E53, E24, E29/Svk17, E50, Svk2, Svk26, Svk29, Svk39, E36, E16, E52, Z24 och Svk40 fanns ingen text i v52 som motsade beslutet, så där ändrades bara märkningen.
- Matrisen har ingen oberoende granskning av omgång 6 ännu.
