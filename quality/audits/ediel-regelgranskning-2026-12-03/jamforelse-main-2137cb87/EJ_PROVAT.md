# Ej prövade regelrader

En rad står som EJ PRÖVAD av något av följande skäl:
- granskaren kunde inte knyta raden till ett entydigt kodställe;
- raden kräver ett sammanhang som inte gick att återskapa, till exempel en bilateral behörighet eller en jämförelse mot det egna originalet i databasen;
- raden hör till ett annat område;
- **raden hanns inte med inom tidsramen.**

EJ PRÖVAD räknas aldrig som OK. Varje rads skäl står i `motivering` i `JAMFORELSE_v54_mot_main.jsonl.gz`.

| Område | KÄLLA | HÄRLEDD | BESLUT | GRIDEX | PROV | Summa |
|---|---:|---:|---:|---:|---:|---:|
| A | 13 | 15 | 0 | 12 | 0 | 40 |
| B1 | 3 | 0 | 0 | 0 | 0 | 3 |
| B2 | 180 | 272 | 3 | 147 | 19 | 621 |
| C1 | 793 | 514 | 1 | 304 | 138 | 1750 |
| C2 | 223 | 400 | 2 | 196 | 149 | 970 |
| D | 15 | 31 | 0 | 16 | 0 | 62 |
| E | 103 | 131 | 0 | 5 | 5 | 244 |
| F | 651 | 402 | 1 | 117 | 3 | 1174 |
| G | 60 | 96 | 31 | 59 | 1 | 247 |
| **Totalt** | 2041 | 1861 | 38 | 856 | 315 | 5111 |

## Grupper och skäl

- **Hanns inte med (cirka 1436 rader).** C1 883 rader (motiveringen anger tidsramen) och F 553 rader (bygg- och processregler i UTILTS-flikar som inte prövades individuellt). Detta är den största gruppen. Raderna bör prövas innan de räknas som byggda.
- **GRIDEX-rader (cirka 850).** Gridex egna design- och driftkrav, till exempel larm, bevakning och manuella steg, prövades inte en och en. De bör prövas tillsammans med respektive funktion.
- **Nätets skyldigheter och mätpunktsadministration i C1 (cirka 200).** Gridex mottagning av dem spårades inte rad för rad.
- **UTILTS-elementrader i F (cirka 340).** Elementrader med svensk status R/D/X men utan fältnummer. Formatet kontrolleras generellt av UNSM-grammatiken, men raderna jämfördes inte en och en.
- **APERAK (cirka 245).** UTILTS-fältkontroller enligt Bilaga 1 som hör till område F, PRODAT-fältrader som hör till B1, processrader för Z04A, Z15/Z18 och Z25, samt prov utan körbart test.
- **Version och beslut i G (cirka 250).** 19 manuella portalsteg, 139 beslut och tvärgående regler vars fältnivå prövas i område A–F, samt cirka 90 lag-, föreskrifts- och kodflikskrav (EIFS, elmarknadslagen, transport, AI/BI, fält 227/310) som hör till andra områden.

**Förslag.** Pröva EJ PRÖVAD-raderna i samma PR som rättar eller bygger om respektive funktion. Då görs prövningen mot den nya regeln i registret. De rader som inte hanns med prövas först.
