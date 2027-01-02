# 106. Nätägaren nekade meddelandet

[Simuleringen på 5abcba7b](https://github.com/heke99/gridex-ops-platform/blob/simulering/2026-12/quality/simulation-2026-12/RAPPORT-5abcba7b.sv.md) visade att uppgiften i AT-57 och N08 saknade en användbar orsak. När nätägaren avvisar kundens identitet visas nu följande i uppgiften, på kundkortets flik **Ärenden** och i **Ärenden**.

> Kund-id är felaktigt.
> Kontrollera personnummer eller organisationsnummer på kundkortet och rätta det vid behov.

Den som får ett avslag om en dubblett hänvisas till det tidigare ärendet. Om bytet redan är avgjort står det kvar att det inte ändras. Vid osäker koppling ska handläggaren kontakta nätägaren innan något skickas om. Inga beslut, utskick eller tidsfrister har ändrats.

## Underlag

[Regel T-30](../../lib/ediel/rules/generated/process.prodat.04.json) skiljer godkänt objekt (100), applikationsfel (40), saknad uppgift (41) och felaktig uppgift (42). [Fälten och applikationsfelen](../../lib/ediel/prodat/prodatAperakText.ts) följer PRODAT 26.A §2.2 och §3.3. Exemplet motsvarar 42 med fält 227 enligt E-A905-KUNDID. Samma tolkning med meddelandets egna skiljetecken används vid mottagning och i ärendeöversikten.

Nya uppgifter lagrar svensk orsak och åtgärd utan svarstextens personuppgifter. Felkoder ligger separat och visas bara i superadmins hopfällda detalj. För äldre uppgifter med den tekniska standardtexten hämtas svaren samlat per bolag. Även kund, riktning, meddelandetyp och svarsreferens ska stämma. Uppgifterna skrivs inte om i efterhand. Om ett äldre svar saknas, om det är oklart vilken anläggning svaret gäller eller om koden är okänd, görs ingen tolkning av fri text.

## Lokala prov

Sju prov reproducerade bristerna före ändringen. Prova på nytt från projektroten med en arbetare och enbart syntetiska uppgifter.

```sh
NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" node_modules/.bin/vitest run --maxWorkers=1 --testTimeout=60000 __tests__/{ediel-prodat-aperak-inbound-consumer,r4456-switch-reply-review,rejected-switch-correction,rad51-current-task-review,case-overview-page,case-overview-live}.test.ts
```

Proven täcker mottagning, skapad uppgift, rendering för handläggare och superadmin, okända eller motstridiga svar och kundkortets och ärendeöversiktens läsningar med radregler för två bolag i lokal PGlite. Sidproven gäller serverrenderad text. Ingen verklig trafik mot en nätägare.
