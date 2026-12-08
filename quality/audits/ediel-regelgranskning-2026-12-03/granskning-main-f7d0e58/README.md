# Granskning 2: Gridex OPS main (f7d0e58) mot byggmatris v54

Det här är en fullständig granskning av alla Ediel-regler och av hur systemet fungerar: när något händer, hur det ska fungera och var i koden det sker. Ingen kod i Gridex OPS har ändrats. Granskningen bygger vidare på `../jamforelse-main-2137cb87/`. Där har 5 077 rader som tidigare inte var prövade nu prövats, och mina egna dokument har granskats.

| Fil | Innehåll |
|---|---|
| `FELREGISTER.md` och `felregister.tsv` | Alla bekräftade och troliga fel, en rad per sakfråga och sorterade per flöde. Varje fel anger när det uppstår, var i koden det finns, hur det ska fungera, hur det fungerar i dag och vad det får för konsekvens. |
| `FLODESKARTA.md` | Hur systemet ska fungera och fungerar i dag, flöde för flöde och steg för steg, med NÄR, HUR, VAR och STATUS |
| `GRANSKNING_EGNA_DOKUMENT.md` | Fel i byggmatrisen (N01–N22, utöver M1–M11) och i mina dokument (D01–D51), med föreslagna rättelser |
| `JAMFORELSE_v54_mot_main.jsonl.gz` | En post per regel-ID (41 634) med utfall, sakfråga, verdikt, allvarlighet, kodställe och motivering. Granskning 2 lade till fälten `granskning2_utfall` och `fp2_skal`. |
| `EJ_PROVAT.md` | De 33 rader som kräver motpart, portal eller drift för att kunna prövas |
| `underlag/` | Utfall från granskning 2 per område, felkontrollens kluster och rader (w1–w3), matrisfynd, dokumentfynd och de körda proven (`prov/`). Lokala sökvägar är ersatta med platshållare. |

**Granskningskedjan**
- Nio områdesgranskare och två granskare av mina egna dokument arbetade parallellt.
- Tre oberoende verifierare gjorde felkontroll av varje nytt fel. De prövade felen mot källan och koden, med egna prov.
- En oberoende slutgranskare gjorde stickprov. Felandelen var 1,3 % bland OK-raderna och 1,7 % bland FEL-raderna. Slutgranskarens rättelser är gjorda, och de syns i fälten `slutgranskning2` och `fp_kluster` i jsonl-filen.

**Utfall**

| Utfall | Betydelse |
|---|---|
| OK | Koden följer regeln |
| FEL | Koden avviker från en regel med säkerhet KÄLLA eller HÄRLEDD |
| FEL MOT BESLUT | Koden avviker från ett ägarbeslut |
| AVVIKELSE MOT GRIDEX-KRAV | Koden avviker från ett Gridex eget krav |
| SAKNAS I KODEN | Funktionen finns inte |
| MEDVETET EJ INFÖRT | Funktionen saknas enligt ägarbeslut (E74 och S07) och räknas inte som fel |
| LUCKA | Raden är en av de 7 öppna luckorna, och koden följer luckans tillfälliga val |
| UTANFÖR-ANM | Raden gäller nätets, BRP:s, gasens eller eSetts roll, eller ligger utanför Gridex roll |
| EJ PRÖVAD | Raden går inte att avgöra utan motpart eller drift |

## Provfiler som text
Alla provfiler (`.ts`, `.js`, `.cjs`, `.mjs`) under `underlag/` och övriga kataloger i denna revision är sparade med tillägget `.txt` så att repots lint, typkontroll och testkörning inte plockar upp dem som kod. Innehållet är oförändrat; ta bort `.txt` för att köra ett prov lokalt.
