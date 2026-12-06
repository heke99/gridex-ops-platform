# Jämförelse: Gridex OPS main (2137cb87) mot byggmatris v54

| Fil | Innehåll |
|---|---|
| `GAPRAPPORT.md` | Sammanfattning, utfall per område, tidskritiska punkter, fel mot ägarbeslut, bekräftade fel per allvarlighet, hårdkodning och metod |
| `ATGARDSPLAN.md` | Små PR:er i ordning (fas 0–4) och de beslut ägaren behöver fatta |
| `ARKITEKTUR_CENTRALA_REGLER.md` | Förslaget: en regel per fil, register, matrisen som enda källa, CI-vakter och migrering i små steg |
| `JAMFORELSE_v54_mot_main.jsonl.gz` | En post per regel-ID (41 634) med utfall, sakfråga, verdikt, allvarlighet, kodställe, test och motivering |
| `KLUSTER.tsv` | 115 sakfrågor med verdikt, allvarlighet, kodställe, källa och bevis |
| `FALSKA_POSITIVA.md` | Sakfrågor som var falskt positiva, och omklassade rader |
| `EJ_PROVAT.md` | Rader som inte prövades, med skäl |
| `MATRIS_ANMARKNINGAR.md` | Föreslagna rättelser och avgränsningar av matrisen (omgång 20) |
| `underlag/` | Granskningsrapporterna per område (A–G) och radlistorna från felkontrollen (v1–v3) |
| `underlag/prov/` | Granskarnas och verifierarnas prov, skript och utdata. Lokala sökvägar är ersatta med `<WT>` (worktree för main 2137cb87), `<JMF>` och `<SCRATCH>`. Utdatafiler över 300 kB är inte med; de kan återskapas genom att köra proven. |

**Utfall:** OK, FEL, FEL MOT BESLUT, AVVIKELSE MOT GRIDEX-KRAV, SAKNAS I KODEN, LUCKA, EJ PRÖVAD och UTANFÖR-ANM. Utfallen följer `../regelmatris-v54/JAMFORELSE_INSTRUKTION.md`. LUCKA betyder att raden är en av de 7 öppna luckorna och att koden följer luckans tillfälliga val. UTANFÖR-ANM betyder att raden ligger utanför Gridex roll, se `MATRIS_ANMARKNINGAR.md`.

**Granskningskedja:** nio granskare jämförde, tre oberoende verifierare gjorde felkontroll och en oberoende slutgranskare drog 190 stickprov (OK 1,7 % fel, FEL ≤ 1,7 %). Slutgranskningens rättelser är införda; se fältet `slutgranskning`.

**Läge:** granskningen är skrivskyddad. Ingen produktionskod har ändrats, och inget har sänts till marknaden eller Svenska kraftnät. Inga verkliga kunduppgifter och inga MCP-anrop användes.
