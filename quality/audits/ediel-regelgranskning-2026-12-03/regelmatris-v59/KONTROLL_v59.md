# Kontroll av regelmatris v59 (omgång 24)

Rapporten skrivs av `bygg_v59.py`. Bygget skriver ingenting om någon kontroll är FEL. Facitkontrollerna (`facit_*`) läser granskarens radlistor i `facit/` och använder egna, enkla villkor, inte byggets klassning.

## Indata

| Fil | sha256 |
|---|---|
| `regelmatris-v58/regler_v58.jsonl.gz` | `e87e94a9d18f10fbd0db6ec933a4fce5061da2825b2803e18d63a74eb6efcd1d` |
| `regelmatris-v58/regler_v58_utanfor.jsonl.gz` | `65eee5ec4a40dff836cf3bb8634eb6a56deb1a42ff680200a47c31472ac8b630` |

## Automatiska kontroller

| Kontroll | Villkor för fel | Antal fel | Utfall |
|---|---|---|---|
| `unika_id` | samma id mer än en gång | 0 | OK |
| `radantal` | v59 har samma antal rader som v58 | 0 | OK |
| `inga_omojliga_intervall` | giltig_fran > giltig_till | 0 | OK |
| `inga_26A_utan_slutdatum` | utgava "26.A r4" utan slutdatum 2027-03-31 eller tidigare | 0 | OK |
| `facit_C1` | rad i granskarens C-1-lista som slutar med 26.A utan att själv nämna E2SE6A eller "Gällande 26.A" | 0 | OK |
| `facit_C2` | V02 eller MSG-P-Z08H slutar inte 2027-03-31 | 0 | OK |
| `facit_C3` | rad i granskarens S17-lista som citerar 27.A men slutar med 26.A utan att tryckt status skiljer eller texten nämner E2SE6A | 0 | OK |
| `facit_C4` | rad i granskarens C-4-listor som står i en täckningslucka | 0 | OK |
| `facit_C5` | FK-AP-PRODAT-UNH0057 och Z10M F240/F320 pekar inte på rätt 27.A-rad | 0 | OK |
| `facit_C6` | PN-rad (GP7-01, GP7-02, GP7-03, GP7-06, FE-02) med 26.A-källa utan utgåvan "26.A r4 + 27.A r1" och utan annan källa | 0 | OK |
| `tackning_finns_och_galler` | rad som slutar 2027-03-31 utan tackning_27a, eller vars täckande rad inte gäller från 2027-04-01, eller vars lucka inte stämmer | 0 | OK |
| `luckantal_stammer` | luckradens antal stämmer inte med antalet rader som hänvisar till den | 0 | OK |
| `luckor_tomma_stangda` | lucka utan rader som inte är stängd, eller stängd lucka med rader | 0 | OK |
| `varje_andring_har_post` | rad med andringar_v59 utan ändringspost | 0 | OK |
| `varje_post_har_kalla` | ändringspost utan källa, citat, motiv eller fynd | 0 | OK |

Samlat utfall: **alla kontroller OK**.

## Räknetal

| Säkerhet | v58 | v59 |
|---|---|---|
| BESLUT | 75 | 75 |
| GRIDEX | 962 | 962 |
| HÄRLEDD | 7590 | 7590 |
| INFO | 4408 | 4410 |
| KÄLLA | 31721 | 31721 |
| LUCKA | 20 | 18 |
| PROV | 5156 | 5156 |

## Ändrade rader per fynd

| Fynd | Rader | Poster |
|---|---|---|
| C-1 | 298 | 528 |
| C-2 | 7 | 14 |
| C-3 | 63 | 126 |
| C-4 | 36 | 55 |
| C-5 | 2632 | 2632 |
| C-6 | 0 | 0 |
| **Unika rader** | **2979** | **3355** |

## Klassning av raderna i omfånget

Omfånget är rader som omgång 21–23 gav eller tog bort slutdatum för (A-6, B-1, B-3) och KÄLLA/HÄRLEDD-rader som gäller före 2027-04-01 utan utgåva och slutdatum.

| Klass | Rader | Redan rätt i v58 | Ändrade |
|---|---|---|---|
| texten binder till 26.A → slutar 2027-03-31 | 41 | 34 | 7 |
| texten anger båda perioderna → öppet slut | 0 | 0 | 0 |
| källfälten citerar 26.A och 27.A → båda utgåvorna | 913 | 713 | 200 |
| tryckt status skiljer → slutar 2027-03-31 | 0 | 0 | 0 |
| annan källa än PRODAT 26.A → öppet slut | 185 | 52 | 133 |
| bara PRODAT 26.A → slutar 2027-03-31 | 2586 | 2582 | 4 |

## Täckning från 2027-04-01

| Utfall | Rader |
|---|---|
| i lucka | 1345 |
| till lucka | 8 |
| täckt: samma variant och fält | 1280 |
| täckt: tvillingrad | 7 |
| ur lucka, inget slutdatum | 95 |
| ur lucka, täckt | 14 |

| Lucka | Rader |
|---|---|
| `L-V56-27A-01` | 659 |
| `L-V56-27A-02` | 239 |
| `L-V56-27A-03` | 60 |
| `L-V56-27A-04` | 108 |
| `L-V56-27A-05` | 74 |
| `L-V56-27A-06` | 73 |
| `L-V56-27A-07` | 0 |
| `L-V56-27A-08` | 60 |
| `L-V56-27A-09` | 40 |
| `L-V56-27A-10` | 0 |
| `L-V56-27A-11` | 3 |
| `L-V56-27A-12` | 0 |
| `L-V56-27A-13` | 0 |
| `L-V56-27A-14` | 29 |
