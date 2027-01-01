# 50. Låstid och storlek för 680650

[Sex körningar på PostgreSQL 17](https://github.com/heke99/gridex-ops-platform/actions/runs/53180873095/job/164684084561) på c9eed273a392699e855d15d6ab37aca503a092d9. En tom behållare med avstängt nätverk byggde alla tolv index på sju tabeller. Vi använde de påhittade uppgifterna från del 43, tolv bolag och bara de kolumner som behövs. Varje omgång rullades tillbaka.

| Antal händelser | Tre byggtider i millisekunder | Median | Alla tolv index |
| ---: | --- | ---: | ---: |
| 1 200 | 8,35 / 6,22 / 6,11 | 6,22 ms | 184 KiB |
| 12 000 | 23,28 / 22,86 / 22,77 | 22,86 ms | 352 KiB |

För varje körning bekräftade databasen att sju tabeller fortfarande hade delat lås (ShareLock) efter sista indexet. Det hindrar vanliga skrivningar tills transaktionen avslutas. Tiden gäller från strax före första bygget till mätningen efter det sista. Den uppskattar hur länge det första låset kan hållas under själva bygget. Övriga lås tas senare. Ingen parallell trafik, kötid eller tid för slutlig lagring ingår.

**Rekommendation.** Behåll 680650 samlad vid den prövade storleken. Ändra ingen befintlig migrering. Bredare tabeller, större mängder äldre poster, andra samtidiga skrivningar och en större omgivande transaktion kan öka väntan. Före en verklig installation behöver ansvarig jämföra storleken mot en representativ kopia och mäta med samtidiga skrivningar. Avbryt vid lång låsväntan och planera separat installation om skrivpausen blir för stor. Ingen driftdatabas har lästs eller ändrats.

[Provprogrammet](las.py) genererar SQL för en tom, fristående provdatabas. [Körningen](../../.github/workflows/vaga09-local.yml) använder en lokal anslutning i behållaren.

## Högst fem sekunders väntan per lås

[Det separata psql-provet](680650-med-lasgrans.psql) läser originalfilen en gång i en egen transaktion med `SET LOCAL lock_timeout = '5s'`. Originalet och dess kontrollsumma är oförändrade. Gränsen gäller väntan på varje lås, inte hur länge ett taget lås hålls. I samlingen behöver den som kör migreringarna sätta motsvarande gräns i samma transaktion före 680650. Att bara köra den vanliga migreringen ger ingen ny gräns. Kör inte indexen två gånger.

[Sex nya körningar med gränsen](https://github.com/heke99/gridex-ops-platform/actions/runs/53187402141/job/164704697971) gav medianerna 6,24 ms och 22,09 ms, med samma antal lås och samma storlekar. I detta prov var ingen annan ansluten. Det bekräftar inställningen och indexbygget, inte hur ofta en väntan skulle avbrytas i drift.
