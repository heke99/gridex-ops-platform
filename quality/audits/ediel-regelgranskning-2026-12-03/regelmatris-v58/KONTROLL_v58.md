# Kontroll av regelmatris v58 (omgång 23)

Rapporten skrivs av `bygg_v58.py`. Bygget skriver ingenting om någon kontroll är FEL.

## Indata

| Fil | sha256 |
|---|---|
| `regelmatris-v57/regler_v57.jsonl.gz` | `99e4bb8908362ef72cd5ec4bf178091e2c80775c75efde803dbb668a3146a288` |
| `regelmatris-v57/regler_v57_utanfor.jsonl.gz` | `65eee5ec4a40dff836cf3bb8634eb6a56deb1a42ff680200a47c31472ac8b630` |

## Automatiska kontroller

| Kontroll | Villkor för fel | Antal fel | Utfall |
|---|---|---|---|
| `unika_id` | samma id mer än en gång | 0 | OK |
| `radantal` | v58 har samma antal rader som v57 | 0 | OK |
| `inga_omojliga_intervall` | giltig_fran > giltig_till | 0 | OK |
| `inga_26A_utan_slutdatum` | utgava "26.A r4" utan slutdatum 2027-03-31 eller tidigare | 0 | OK |
| `b1_bara_26A_utan_slutdatum` | KÄLLA/HÄRLEDD som gäller före 2027-04-01 utan utgåva och slutdatum, med bara 26.A som källa (alla källkolumner, rättat mönster) | 0 | OK |
| `b3_avslutad_trots_27A` | rad som A-6 gav slutdatum fast källkolumnerna citerar 27.A med lika status och texten inte är bunden till en utgåva | 0 | OK |
| `b4_b5_tackning_eller_lucka` | avslutad rad som både har 27.A-rad för samma variant och fält och står i lucka, eller ingetdera | 0 | OK |
| `luckantal_stammer` | luckradens antal stämmer inte med antalet rader som hänvisar till den | 0 | OK |
| `b2_316_n05` | Z09B/D/F/G-F-316 tillåter 41/42, eller Z06E/Z09E-F-316 har D-texten | 0 | OK |
| `b6_s19_utan_start` | B-6-rad utan giltig_fran | 0 | OK |
| `varje_andring_har_post` | rad med andringar_v58 utan ändringspost | 0 | OK |
| `varje_post_har_kalla` | ändringspost utan källa, citat, motiv eller fynd | 0 | OK |

Samlat utfall: **alla kontroller OK**.

## Räknetal

| Säkerhet | v57 | v58 |
|---|---|---|
| BESLUT | 75 | 75 |
| GRIDEX | 962 | 962 |
| HÄRLEDD | 7590 | 7590 |
| INFO | 4406 | 4408 |
| KÄLLA | 31721 | 31721 |
| LUCKA | 22 | 20 |
| PROV | 5156 | 5156 |

## Ändrade rader per fynd

| Fynd | Rader | Poster |
|---|---|---|
| B-1 | 193 | 403 |
| B-2 | 6 | 6 |
| B-3 | 760 | 2276 |
| B-4 | 43 | 52 |
| B-5 | 5 | 5 |
| B-6 | 6 | 12 |
| **Unika rader** | **962** | **2754** |

## A-6-urvalet omprövat (B-1, B-3)

| Grupp | Klass | Rader | Åtgärd |
|---|---|---|---|
| A-6 i v56 | 26 | 2694 | behåller slutdatum |
| A-6 i v56 | 26-textbunden | 119 | behåller slutdatum |
| A-6 i v56 | annan | 170 | inget slutdatum (annan källa) |
| A-6 i v56 | bada | 713 | utgåvan 26.A r4 + 27.A r1, inget slutdatum |
| inte ändrade i v56 | 26 | 21 | slutdatum 2027-03-31 |
| inte ändrade i v56 | 26-textbunden | 33 | ingen ändring |
| inte ändrade i v56 | None | 7429 | ingen ändring |
| inte ändrade i v56 | annan | 458 | ingen ändring |
| inte ändrade i v56 | bada | 703 | ingen ändring |

Nya slutdatum (B-1): 21. Slutdatum borttaget (B-1, B-3): 883. `AP-PRODAT-A204` och `BYGG-AP-P-02` har fått utgåvan "26.A r4 + 27.A r1" efter jämförelse med `P27-AP-A204`.

## Luckor (B-4, B-5)

Täckningen räknas bara när en 27.A-rad gäller samma variant och fält (samma huvudtyp när raden saknar variant). 134 rader togs ur luckorna och 44 lades till.

| Lucka | Rader |
|---|---|
| `L-V56-27A-01` | 659 |
| `L-V56-27A-02` | 239 |
| `L-V56-27A-03` | 89 |
| `L-V56-27A-04` | 108 |
| `L-V56-27A-05` | 100 |
| `L-V56-27A-06` | 73 |
| `L-V56-27A-07` | 24 |
| `L-V56-27A-08` | 60 |
| `L-V56-27A-09` | 40 |
| `L-V56-27A-10` | 7 |
| `L-V56-27A-11` | 8 |
| `L-V56-27A-12` | 0 |
| `L-V56-27A-13` | 0 |
| `L-V56-27A-14` | 39 |

## B-6

Fick giltig_fran 2027-04-01: `FT-16`, `FT-16-GRIDEX`, `V29-S19-21`, `SENERGI-K-Z13S-Z03`, `ENERGI-QUARTER`, `V48-U11-SVAR`.

Inte ändrade: `BD-05` (den allmänna regeln gäller före 2027-04-01; S19-meningen är daterad i texten); `KRAV-09923FF-SVAR` (texten daterar själv S19 till 27.A (2027-04-01)).

