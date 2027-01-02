# 130 · Första elhandelsfakturan

**Provunderlag, ej godkänd leverans.** Använd enbart syntetiska kunder i en isolerad miljö. Testet godkänner och numrerar lokalt utan att skicka. Inga partneranrop ingår.

## Kontrollista

- [ ] Första bolaget i årsprovet har 743 timmar à 1 kWh och en sent mottagen timme på 3,25 kWh i december 2026. Stäm av 746,25 kWh i SE3 mot avtalet Prov Fast 12. Det nya januaripriset får inte användas.
- [ ] 81 öre/kWh ger 604,4625 kr. Avrundat netto är 604,46 kr. Momsen på 25 % blir 151,115 kr och avrundas till 151,12 kr. Radsummor, XML, kundvyn, kund-API och PDF ska ge **755,58 kr**. Ingen fakturaavgift.
- [ ] Kontrollera nummer OWN-000100009, avtalets bindningsslut 2027-01-01 och en månads uppsägningstid. Med simulerad utskicksdag 2027-01-05 och 30 dagars frist blir förfallodagen 2027-02-28 enligt konsumentregeln i systemet.
- [ ] Stäm av OCR inklusive inledande nollor mot utfärdarens oberoende provbesked. Nordfin-filen lämnar PaymentReference tom i nuvarande kod. Ett fakturanummer bekräftar inte OCR. Klarlägg utfärdare och kontrollregel innan godkännande.
- [ ] Kör även motsvarande underlag med uppskattad förbrukning. Kontrollera texten **Uppskattad förbrukning** på raden och i kundens dokument. Den förklarande raden får inte ändra beloppet.
- [ ] Använd en separat försäljning på 1 kWh utan godkännande av negativa spotpriser. Vid −10 respektive 0 öre ska beloppet inte öka. Vid 50 öre och avdrag 2 öre ska 755,10 kr återstå. Separata äldre avtalsvillkor prövas i production-negative-spot-only.

## Körning

```bash
./node_modules/.bin/vitest run --maxWorkers=1 \
  __tests__/first-invoice-reconciliation.test.ts __tests__/r4456-invoice-year.test.ts \
  __tests__/production-negative-spot-only.test.ts __tests__/invoice-rounding-nordfin-e2e.test.ts \
  __tests__/customer-portal-invoice-detail-api.test.ts __tests__/r4456-last-pris-fakturaavgift.test.ts
```

För PDF krävs lokalt installerat `pdftotext`, en redan tillgänglig syntetisk partnerkopia utanför repot och dess bekräftade OCR som text. Ange sökvägen i `GRIDEX_FIRST_INVOICE_COPY` och referensen i `GRIDEX_FIRST_INVOICE_OCR`. Kör följande för den uppmätta fakturan. Upprepa med den uppskattade kopian och `GRIDEX_FIRST_INVOICE_ESTIMATED=1` för samma provbelopp.

```bash
GRIDEX_FIRST_INVOICE_PDF=1 ./node_modules/.bin/vitest run --maxWorkers=1 __tests__/first-invoice-reconciliation.test.ts
```

## Avgränsning

PGlite-provet återanvänder årsprovets käll- och behörighetsantaganden. Kundens inloggning, hämtning av fakturahuvudet och publiceringen simuleras. Sidrenderingen och API-rutten använder samma numrerade faktura med simulerad utgivningsstatus och förfallodag från filen. Den uppskattade varianten provar märkningen i exporten med färdig textrad. Granska faktiskt utskick, rätt OCR-beslut, hämtning av PDF, märkning i kundvyn och den visuella PDF-layouten separat. Saknad PDF eller överhoppat PDF-prov lämnar punkten öppen.

Körmiljön startade inte vid framtagningen. Endast separat JavaScript-kontroll av textjämförelsen och facit utfördes. Inga mätvärden, dokument eller betalningsuppgifter från drift användes.
