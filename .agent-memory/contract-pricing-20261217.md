# Avtalsprissättning — egna rader och rabatter (2026-12-17)

Ägarens beslut: månadsavgift debiteras alltid hel månad; rabatt stannar på 0 kr;
en gren i tur och ordning (`claude/sweet-cerf-d80yxp`); gamla avtal får raderas
i produktion och staging efter uttrycklig lista och ja (Ediel/E2E-testtenants
undantas); manuella rader behövs både per avtal och per faktura före godkännande.

Filansvar utan refclaim (proxy 403 på `git/refs`), anmält i
[#840](https://github.com/heke99/gridex-ops-platform/issues/840#issuecomment-7809136734).

## PR1 — beräkningen (endast TypeScript)

- `normalizePriceComponent` läser både snake_case och camelCase. Valda
  avtalsrader frystes i camelCase och föll tidigare bort tyst från fakturan,
  både internt och via webben.
- Resolvern stoppar fakturan med tydligt fel för en oläsbar frusen rad
  (undantag: legacy `fixed_price`).
- Rabatt: `sek_once` → `once_per_contract`; tidsbegränsad rabatt täcker exakt
  N hela fakturamånader (`campaignCoversPeriod`); `calendar_month` följs;
  procentbas bara för procent, valideras mot avtalets andelar; standardbas
  `energy_cost_ex_vat` i formuläret; `energy_cost_inc_vat` utan dubbel moms;
  rabatt kapas vid 0 kr (`discount_capped_at_zero` i radens metadata).
- 0 kr-taket ligger i `finalizePricingPreview` på avrundade belopp (exkl. och
  inkl. moms); kalkylatorn märker rabattrader med `discount_line`. Är perioden
  redan negativ utan rabatt blir rabatten 0 kr. Korrigering/avstämning märks
  inte och speglar preliminär rad; om den preliminära rabatten kapades kan
  avstämningen återföra mer än som gavs (känd kantfallsbegränsning, PR2/senare).
- `unitLifecycleConflict` avvisar motstridig enhet och debiteringsfrekvens.
- Tester: `__tests__/contract-pricing-chain.test.ts`,
  `__tests__/contract-discount-billing.test.ts`.

## PR3 del 1 (lokal commit, ej pushad 2026-12-18)

- Egna rader kan läggas till i standardläget; avancerat läge behövs bara för
  flera prisalternativ. Varje rad: Typ (Avgift/Rabatt), Namn på fakturan,
  belopp (positivt på skärmen, rabatt lagras negativ med `custom_discount`),
  enhet, "Hur ofta" (endast frekvenser som admin-sparning godtar), "När raden
  kommer med". Kod, kundnamn i offert och bokföringsklass under "Tekniska fält".
- Nya rader får `periodization_rule: full_month` (ägarbeslut hel månad).
- Etiketter och radhjälpare: `lib/pricing/commercialComponentLabels.ts`;
  test `__tests__/contract-component-row-editor.test.ts`.
- Exempelfaktura (första månaden) i editorn: `lib/pricing/exampleInvoice.ts`,
  samma kalkylator och avrundning som fakturan, inkl. månads- och fakturaavgift
  från formuläret; test `__tests__/contract-example-invoice.test.ts`.
- Avtalsformuläret har fem steg med stegnavigering överst: Grunduppgifter,
  Pris, Avgifter, Egna rader och rabatter, Avtalsvillkor.
- Användaren vill ha en PR och en CI-körning i slutet: committa lokalt, pusha
  först när allt är klart och Codex Ediel-arbete inte påverkas.

- Två oberoende granskningar av UI-delen (2026-12-18): båda APPROVE efter
  rättningarna i `b8db692da` (exempelfälten utanför formuläret, sparat
  prisalternativ öppnas i avancerat läge, procent på saknad prisdel nekas vid
  sparning, ingen ny "kr per händelse"-rad, radtyp återställs). Kvar som nit:
  exemplet läser avtalstyp, inte andelar, för mixavtal med 0 % spot/portfölj.
  Releasenotering: befintliga avtal med procentrad på saknad prisdel måste
  rättas innan de kan sparas igen.

## Samlad fakturaavgift (bekräftat fel, 2026-12-18)

- Varje anläggnings prissättning körs med `invoiceCreated: true`
  (`lib/pricing/engine.ts`, ca rad 332), så varje körning får avtalets
  fakturaavgift (`lifecycle per_invoice`).
- `gridex_prepare_consolidated_invoice_v1` (senast i
  `supabase/migrations/20261129215200_apply_invoice_rounding_and_test_correction_basis.sql`)
  lägger ihop alla källors rader (`native_lines || money->'lines'`) och
  projicerar dem utan att ta bort dubbletter. En samlad faktura för N
  anläggningar får därför N fakturaavgifter.
- Rättningen hör till PR2 (migration efter #1499/#1505): behåll en
  fakturaavgift per samlad faktura i gruppens pengar och dokumentrader.
  Totalen räknas redan om från `grouped_money`, så de förseglade körningarna
  behöver inte ändras. Kräver databastest hos befintlig producent eller i CI.
- Ägarbeslut 2026-12-18: när avtalen har olika fakturaavgift gäller den
  högsta; övriga fakturaavgiftsrader tas bort från den samlade fakturan.

## Kvar

- PR2 (migration, efter #1499/#1505): `customer_invoice_lines` med spårning,
  manuella rader per avtal och per faktura, enhetsspärren i
  `gridex_create_or_version_contract_pricing` saknar `sek_site_month`/`sek_year`, brytavgift.
- PR3 (UI) resten: kundkortets rader,
  ta bort Prismotorns "Lägg till avgift" och legacy-extraavgifter. Meny efter #1511.
- Senare: partner-API efter #1468/#1469, samlad fakturaavgift i PR2,
  radering av gamla avtal efter lista och ja.
- Offerten räknar anläggningsrader × `siteCount`, fakturan per avtal (`siteCount: 1`);
  korrekt så länge ett avtal gäller en anläggning — verifieras i PR2.
