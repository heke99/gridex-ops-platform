# Kontroll av regelmatris v53

**Fil:** `Ediel_regelmatris_Gridex_OPS_v53.xlsx`, SHA-256 `dc892a83ae885ff286803d5fd44f5bcd6affb99723861999cc1bfba966654a5c`.
**Bygger på** v52, SHA-256 `20f48be68c703704ade80b60f722ef7ee8712818fbf4cdb715f50dda89fac250`. v52 är inte ändrad.

## Ändringar

Omgång 6 för in den slutliga beslutstabellen (`../beslut/BESLUTSTABELL_v53.tsv`, 149 poster). Ändringsloggen innehåller 1 615 ändringar. Varje ändring har källan "Beslutstabell v53 <ID>; <källa>". Loggen finns i fliken **Rättningar v53**, som hette Rättningar v52. Namnbytet bryter ingen länk, eftersom ingen cell eller länk pekade på fliken. Samma logg finns i `rattningar_v53.csv`, där kolumnen Omgång anger omgång 1–6 och totalt 35 565 rader finns. Omgång 1–5 är identiska med `rattningar_v52.csv`.

| Tema | Ändringar | Innehåll |
|---|---:|---|
| a. Märkningar | 1 318 | Alla 911 celler i v52 som var märkta "ÖPPEN FRÅGA" eller "Eget beslut — avviker". Dessutom 407 celler med "öppen fråga" i gemener eller "Öppen fråga Qnn". En stängd fråga märks nu "Beslut 2026-12-05 (ID)" eller "Enligt källa (ID)". En öppen fråga märks "ÖPPEN FRÅGA (ID, till Svk/Ei/jurist). Tills vidare: …". |
| b. Beteendeändringar | 140 | Z04A till och med 2027-06-30 (Svk5). Mottagen Z18 och E37 (E30). DTM+164 med 0000 i normaltid (E19). 530a i E30 och S07 (Svk28). Negativ S02-prognos (Svk31). Intern bevakning (D14). Sexårskravet gäller nätföretaget (J2). Återtag före original (E9). Omsändning (D12). Exakt 50 MW (Svk16). 21-dagarsstart (Svk18). Ombudets adress (Svk35). |
| c. Ny flik **Beslut 2026-12-05** | 151 | 149 rader med ID, Status, Regel, Källa, Testkrav och Kvar att fråga. En ny rad i Flikregister. Start här B2 ändrad till "version 53". |
| d. Verksamhetsbeslut 1a1–1a6 | 6 | Nya rader i Byggansvar i Gridex (1a1, 1a3, 1a4, 1a5) och i EDI avtal och aktörsbevis (1a2, 1a6). |

Fliken Beslut 2026-12-05 skapades med ett förberedande skript, eftersom apply.py inte kan skapa flikar. Skriptet lade bara till rubriker och tabellhuvud, och raderna lades in med ADDROW. Arbetsfilerna och generatorn finns i omgångens arbetskatalog (`andringar6/README_6.md`).

## Maskinella kontroller på hela v53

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

## Kvarvarande ÖPPEN FRÅGA (celler per ID)

Svk3 434 · Ei2 421 · Svk31 92 · Svk9 88 · Svk13 80 · Q-D-03 59 · Svk4 36 · Svk33 18 · Svk1 15 · Svk7 14 · Svk14 9 · Svk5 8 · Svk34 6 · J2 6 · Svk27 6 · Svk35 4 · Svk30 4 · Svk16 3 · Svk21 3 · Svk36 2 · Svk32 2 · Svk18 2 · Ei3 1.

Alla ID som är märkta i matrisen finns i `oppna_fragor_v53.csv`. Femton ID i listan har ingen märkt cell, eftersom v52 inte märkte dem: Svk8, Svk10, Svk15, Svk19, Svk20, Svk22, Svk24, Svk25, Svk29, Svk37, Svk38, Ei1, Ei5, J1 och J3. De finns i fliken Beslut 2026-12-05.

## Vad som återstår

- Historikflikar och kolumner med observerat utfall eller fysiska byggprov är inte omskrivna. Till exempel ligger `DTM+164:…2300` kvar i Lokala byggprov energidelning.
- Beteendeändringarna söktes fram med sökmönster. För E53, E24, E29/Svk17, E50, Svk2, Svk26, Svk29, Svk39, E36, E16, E52, Z24 och Svk40 fanns ingen text i v52 som motsade beslutet, så där ändrades bara märkningen.
- Matrisen har ingen oberoende granskning av omgång 6 ännu.
