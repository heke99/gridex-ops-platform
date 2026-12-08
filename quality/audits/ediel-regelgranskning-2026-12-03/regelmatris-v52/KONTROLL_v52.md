# Kontroll av regelmatris v52

**Fil:** `Ediel_regelmatris_Gridex_OPS_v52.xlsx`, SHA-256 `20f48be68c703704ade80b60f722ef7ee8712818fbf4cdb715f50dda89fac250`. **Utgår från** v51 (`d3f5be87…4e7`, oförändrad).

## Ändringar

33 950 loggade ändringar i fem omgångar, var och en med källa (dokument, sida, citat) i fliken **Rättningar v52** och i `rattningar_v52.csv` (kolumnen Omgång anger vilken):

| Omgång | Ändringar | Innehåll |
|---|---:|---|
| 1 | 12 823 | Fel och motsägelser ur granskningen av v51; PRODAT-byggdata (kodvärden, elementnivå, segmentordning, exakta felkoder); kuvert, CONTRL, kanaler, källregister; frister med egna kolumner; UTILTS-byggdata |
| 2 | 16 016 | Provflikar Z01–Z10, ESCO, energidelning och S02; mottagarkontroller med exakta villkor; AI/BI-prov; kvittenskorrelation; Fältuppslag; SG16; alla 22 grå fält; fristkolumner i fler flikar; tidsserieprodukt i UTILTS-flikarna |
| 3 | 2 706 | UTILTS: mottagarkontroller rad för rad (1 094 rader), roll för elhandel och ESCO, utgångna typer och fält |
| 4 | 2 378 | Rättelser av allt de oberoende kontrollerna fann (nedan) |
| 5 | 27 | Avvikelser som bygghandbokens skribenter och kontroll fann: spärrlista som inte kan hämtas och saknat mottagarcertifikat (följer nu T rev 7 bil. A.3.2.1), mätmetod i Z13 vid energidelning (sändning Z04, mottagning Z03/Z04), Z14VH fält 321 (D→R), versionsrubriken |

## Oberoende kontroll

Fyra granskare som inte gjort några av ändringarna kontrollerade alla ändringar i omgång 1–3 mot källtexten (rapporter i `kontroll/`):

| Kontroll | Ändringar | FEL | OSÄKER | Huvudsakligt innehåll |
|---|---:|---:|---:|---|
| KA (omgång 1: A, C, U) | 4 028 | 17 | 5 | räknefel i Z09F/G-exempel, förstörda provbedömningar, 65 härledda fältnamn i trycks kolumn, sidor |
| KB (omgång 1: B, D) | 8 796 | 5 | 70 | APERAK UNH/S009, fel EIFS-koppling i provsteg, BGM 34 vid fel i huvudet (66 rader) |
| KC (omgång 2) | 16 016 | 878 | 14 | Fältuppslag inte synkad (634 celler), sidor en till två sidor fel, regel-ID som inte fanns |
| KD (omgång 3) | 2 706 | 0 | 3 | negativ S02-energi, villkor för fält 245, två tidszonsegment |

Alla 992 fynd är avgjorda i omgång 4 (`tackning4_F.tsv` redovisar varje fynd och hur det hanterades). 34 öppna frågor kunde stängas med stöd i källan.

## Maskinella slutkontroller på hela v52

| Kontroll | Utfall |
|---|---|
| Varje ändrad cell (33 095 jämfört med v51) finns i ändringsloggen | ja, 0 ologgade |
| Hyperlänkar förlorade jämfört med v51 | 0 |
| Interna länkar som pekar på flik som saknas | 0 av 21 475 |
| Rader utanför sin Excel-tabell | 0 |
| Nya dubbla ID jämfört med v51 | 0 (de dubbletter som finns fanns redan i v51 och avser flikar där kolumn A inte är ett unikt ID, t.ex. provsteg per prov) |
| Tryckt R/D/O-status | orörd utom 6 avsiktliga celler (fyra variantrader, SG16, en certifikatrad); granskningens avstämning mot Svenska kraftnäts Excel-matris gäller därför fortfarande (0 avvikelser) |
| Kvarvarande gamla beslut (utelämnad 313 avvisas, E2SE5A giltig, E37 i Z18-sändning) | 0 i regelflikarna; träffarna är källcitat och kvittenskoden BGM 313 i UTILTS |

## Vad som återstår

- **Öppna frågor** som källorna inte besvarar: se `oppna_fragor_v52.csv` och cellerna märkta "ÖPPEN FRÅGA". De ska till Svenska kraftnät, Ei eller bolagets jurist; de viktigaste står också i [../OPPNA_FRAGOR.md](../OPPNA_FRAGOR.md).
- **Egna beslut** som avviker från källan är märkta "Eget beslut — avviker från …" i cellen.
- **Stickprovat, inte läst rad för rad:** byggtexterna i de största fältmatriserna (maskinellt kontrollerade mot segmentbeskrivningen och Bilaga 4), några kvittensflikar för UTILTS, och kolumner som bygger på UTILTS 25.A r3, Basse eller NBS, vars källtext inte finns i underlaget.
- **Historikflikar** ("Ändringar efter vN", källindex, tidigare kvitton) och kolumner med vad koden faktiskt gjorde är inte omskrivna; där ett observerat utfall strider mot regeln är bedömningskolumnen märkt.
- **Gridex-flikarna** beskriver koden på en äldre main. De prövas i nästa fas, när Gridex OPS rättas mot v52.
