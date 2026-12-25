# Byggtid och sidstorlek för Ediel, 16.5

Mätningen på `00a013831` omfattar sju nya sidor sedan `5ed60bbd7` och sju
tidigare sidor som vi har byggt vidare på för anslutning, balansansvar och
sistahandsleverans. Tabellen visar de tio med längst tid före ändringen.
Sökvägarna börjar med `/admin/ediel/`. Varje par visar före → efter.

| Sida | Sidmodul, ms | Server, byte | Egen klientkod, byte | Egen klientkod, gzip, byte |
|---|---:|---:|---:|---:|
| `anslutningsstatus` | 66.9 → 26.5 | 16481 → 16481 | 387 → 387 | 279 → 279 |
| `signed-brp-declarations` | 62.5 → 184.7 | 33526 → 33527 | 10462 → 10462 | 3076 → 3076 |
| `bi-list` | 61.0 → 24.8 | 19031 → 17460 | 5327 → 3663 | 2254 → 1723 |
| `ny-elhandlare` | 54.1 → 121.0 | 35990 → 35990 | 2866 → 2866 | 1480 → 1479 |
| `transportkontroller` | 42.6 → 26.1 | 29680 → 29680 | 387 → 387 | 279 → 279 |
| `last-resort/areas` | 36.9 → 58.3 | 17903 → 17904 | 387 → 387 | 279 → 279 |
| `prodat-varden` | 34.7 → 116.9 | 28799 → 28799 | 387 → 387 | 279 → 279 |
| `brp-bortfall` | 34.4 → 32.9 | 17071 → 17071 | 234 → 234 | 189 → 189 |
| `metering-archive` | 31.7 → 4.7 | 22536 → 22536 | 8050 → 8050 | 3277 → 3281 |
| `last-resort` | 26.1 → 13.1 | 14177 → 14178 | 387 → 387 | 279 → 279 |

De övriga fyra var `last-resort/[caseId]`, `kontaktprofil`, `ombud`, `metering-archive/access`.

## Vad som ändrades

BI-listans resultat och bläddring läses först efter en lyckad filkontroll.
Första besöket kräver 1664 byte mindre egen JavaScript-kod
(531 byte mindre efter gzip). När ett resultat visas tillkommer
en begäran om 2410 byte (1090 byte med gzip). Totalt blir det då
6073 byte egen klientkod. Ett nytt resultat börjar på första sidan.

## Så gjordes mätningen

Två kalla byggen i samma arbetskopia, med tom `.next` och samma beroenden.
Next kompilerade 73 sidor på 110 respektive 89 sekunder. Ett försök att bygga
hela tjänsten nådde minnesgränsen. Tiderna för oförändrade sidor varierade
kraftigt när andra prov kördes samtidigt. Det går därför inte att tillskriva
ändringen en viss tidsvinst.

```sh
RAYON_NUM_THREADS=2 NEXT_TELEMETRY_DISABLED=1 node --max-old-space-size=4750 node_modules/next/dist/bin/next build --webpack --experimental-build-mode compile --debug-build-paths 'app/admin/ediel/**/page.tsx,app/admin/platform/go-live/**/page.tsx'
```

För varje sida används varaktigheten i mikrosekunder delad med tusen för
`build-module-tsx` i `.next/trace` med lagret `rsc` och sidans `page.tsx`.
Serverstorleken är filen `.next/server/app/<sökväg>/page.js`.
Klientstorleken är summan av `.next/static/chunks/app/<sökväg>/page-*.js`,
även komprimerade var för sig med gzip nivå 9. Delade bibliotek, CSS, HTML
och databasens svar ingår inte. Måtten beskriver kompilering och filer.
De säger inget om väntetiden i webbläsaren.
