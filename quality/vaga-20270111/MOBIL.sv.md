# 80. Mobilbredd och tangentbord

Provet öppnar kundintag, kundkort, Ärenden, avtalsregister, driftstart och företagets signeringssida i en frånkopplad Chromium med 375 × 812 bildpunkter. Sidorna använder verkliga serverkomponenter eller formulär med syntetiska uppgifter och stilmallar byggda från appens CSS. Kundkortet använder samma databasprov som belastningskontrollen.

På varje sida kontrolleras att dokumentet ryms på bredden och att synliga kontroller har text, etikett eller annan namngivning. Varje synligt tabbstopp ska nås med Tab, rymmas vågrätt vid fokus och ha fokusmarkering. En radiogrupp har ett tabbstopp. Shift+Tab ska flytta tillbaka till en kontroll.

Kör från projektroten med installerad Chromium för Playwright eller ange en lokal webbläsare med `GRIDEX_LOCAL_CHROMIUM`.

```sh
GRIDEX_MOBILE_CHECK=1 node_modules/.bin/vitest run --maxWorkers=1 \
  -t '375 px och tangentbord' \
  __tests__/customer-intake-committed-recovery.test.ts \
  __tests__/r4456-admin-page-workload.test.ts \
  __tests__/case-overview-page.test.ts \
  __tests__/admin-tenant-contracts-register.test.ts \
  __tests__/ediel-approval-pages.test.ts \
  __tests__/s-sign-page-behaviour.test.ts
```

Kontrollen gäller sidans första visning. Den täcker inte uppläsning, hela appens navigering, ändringar efter att klientkoden startats eller en fysisk telefon. Inga formulär skickas.

Sex av sex sidprov gick igenom lokalt i separata körningar. För kundkortet användes lokala PostgreSQL 17 med 5 000 syntetiska kunder i valt bolag och en separat laddare för TypeScript. Sidorna har inte provats tillsammans med senare ändringar i andra grenar.
