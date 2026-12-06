# Ej prövade regelrader

En rad är EJ PRÖVAD när granskaren inte kunde knyta den till ett entydigt kodställe, när den kräver ett sammanhang som inte gick att återskapa (till exempel en bilateral behörighet, eller en jämförelse mot det egna originalet i databasen), eller när den hör till ett annat område eller en annan roll.

EJ PRÖVAD räknas aldrig som OK. Varje rads skäl står i `motivering` i `JAMFORELSE_v54_mot_main.jsonl.gz`.

| Område | KÄLLA | HÄRLEDD | BESLUT | GRIDEX | PROV | Summa |
|---|---:|---:|---:|---:|---:|---:|
| A | 13 | 15 | 0 | 12 | 0 | 40 |
| B1 | 3 | 0 | 0 | 0 | 0 | 3 |
| B2 | 180 | 272 | 3 | 147 | 19 | 621 |
| C1 | 793 | 514 | 1 | 304 | 138 | 1750 |
| C2 | 223 | 400 | 2 | 196 | 144 | 965 |
| D | 15 | 32 | 0 | 16 | 0 | 63 |
| E | 107 | 132 | 0 | 5 | 5 | 249 |
| F | 700 | 471 | 1 | 127 | 3 | 1302 |
| G | 234 | 96 | 31 | 59 | 1 | 421 |
| **Totalt** | 2268 | 1932 | 38 | 866 | 310 | 5414 |

## Största grupperna och varför de inte prövades

- **C1 och C2, flöden och processregler (cirka 1 900 KÄLLA- och HÄRLEDD-rader).** Processregler och tolkningar i flikar som "Flöden och byggregler" saknar en entydig kodpunkt. Hit hör också nätets egna skyldigheter, där Gridex mottagning inte spårades rad för rad, och rader där mottagningskontrollen kräver jämförelse mot Gridex eget original.
- **GRIDEX-rader (cirka 870).** Gridex egna design- och driftkrav, till exempel larm, bevakning och manuella steg, prövades inte en och en. De bör prövas tillsammans med respektive funktion.
- **UTILTS (cirka 1 300 rader).** Bygg- och processrader som inte kunde knytas till ett prövat kodställe, elementrader utan fältnummer, nätets skyldigheter samt rader för PRODAT och S01/E30 som ligger i UTILTS-flikar.
- **APERAK (249 rader).** UTILTS-fältkontroller enligt Bilaga 1 som hör till område F, PRODAT-fältrader som hör till B1, processrader för Z04A, Z15/Z18 och Z25, samt prov utan körbart test.
- **Version och beslut (421 rader).** 174 provsteg för rollerna nätägare och BRP, 19 manuella portalsteg och 139 beslut och regler vars fältnivå prövas i A–F.

**Förslag.** Pröva EJ PRÖVAD-raderna när respektive funktion ändå byggs om, i samma PR som rättningen. Då görs prövningen mot den nya regeln i registret.
