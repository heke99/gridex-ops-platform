# O. Återstående rader från CodeQL

Underlaget är [körning 164358499261](https://github.com/heke99/gridex-ops-platform/runs/164358499261) på `7e5f06ec8`. Radnumren gäller den versionen.
Av 27 anmärkningar återkommer 11 i [körning 164502512430](https://github.com/heke99/gridex-ops-platform/runs/164502512430) på `2431a0316`. Claude har hanterat samtliga 12 i den senare körningen, inklusive den tillkomna raden i OpenAPI-provet.
Nedan följer de andra 16 raderna från den första körningen, jämförda med koden på `2431a0316`. Inga varningar stängs eller undantas.

| Fil och rad | Bedömning och åtgärd |
|---|---|
| case-overview-live.test.ts 172 | Textjämförelse i ett prov. Strängen används för att kontrollera antalet dagar, aldrig för att visa HTML. |
| case-overview-page.test.ts 351 | Textjämförelse av ett syntetiskt kundkort. Resultatet används bara i förväntningar. |
| ediel-sc-031-source-owned-business-projection-root-20261014.test.ts 194 | Rättat. L och LK skrivs bara när en separat katalog har valts och befintliga filer får inte skrivas över. |
| Samma fil 241 | Rättat. N använder samma enskilda provkatalog och skapar sin fil med ensam skrivrätt för ägaren. |
| remaining-register-audit-regression.test.ts 13 | Rättat. Frivillig lagring av registervyer använder en ny privat katalog för varje körning. |
| Samma fil 95, ofullständig filtrering | Texten från en syntetisk vy jämförs med den förväntade fakturamånaden i provet. |
| Samma fil 95, HTML-mönster | Borttagna kommentarer från React underlättar strängjämförelsen. Ingen HTML publiceras från resultatet. |
| completeRead.ts 55 | Två skilda format. Först skyddas specialtecken i LIKE, sedan citeras hela mönstret för PostgREST. |
| tgtTestDataFileImport.ts 39 | Cellernas XML blir vanlig text i testimporten. Funktionen är ingen HTML-renderare. |
| Samma fil 182 | Rättat. Kolumnnumret måste vara ett heltal inom A–XFD även om cellreferensen saknas. |
| domainVerification.ts 48 | Rättat. Kräver rätt TXT-post, bekräftad status, rätt domän och en hel SPF-term. |
| manualInboundIngestion.ts 152, tidsåtgång | Rättat. Radbrytningar identifieras i en redan avgränsad tagg utan överlappande blankstegsmönster. |
| Samma fil 152, dubbel avkodning | Rättat. Teckenreferenser i mejlets klartext avkodas en gång. |
| manualMailDocumentParserWorker.cjs 106 | Prov av tom textruta i en kalkylbladskommentar. Resultatet används som ett ja eller nej och visas aldrig. |
| Samma fil 132 | Avsiktligt. Namn på makrodelar kan stå var som helst i sökvägen, medan filändelsen .bin ska stå sist. |
| release-openapi-2027-01-01.1.cjs 117 | Redan ändrad i basen. Utgåvan skrivs med den gemensamma funktionen writeImmutableOpenApi. |

## Lokal kontroll

160 prov gick igenom i sex filer, däribland återläsning av Excel, mejltext, avsändarens domän och registervyer. SQL-provet för SC-031 klarade 64 kontroller med lokala testdata.
För att köra både den syntetiska producenten och den lokala SQL-kontrollen i samma skal används en ny katalog per körning.

```bash
export NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
export SC031_FIXTURE_DIR="$(mktemp -d)"
export EDIEL_PGLITE_MODULE="$PWD/node_modules/@electric-sql/pglite/dist/index.js"
node_modules/.bin/vitest run --maxWorkers=1 __tests__/ediel-sc-031-source-owned-business-projection-root-20261014.test.ts &&
  node scripts/ediel-sc031-source-owned-business-projection-sql-regression-root-20261014.mjs
```
