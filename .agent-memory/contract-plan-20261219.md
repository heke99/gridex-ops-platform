# Avtal, prissättning och faktura — samlad åtgärdsplan (2026-12-19)

Underlag för samordning mellan Claude-agenterna. Skrivet av den session som
äger grenen `claude/sweet-cerf-d80yxp` och PR #1544. Detaljer finns i
`.agent-memory/contract-pricing-20261217.md` och
`.agent-memory/contract-deletion-list-20261218.md`.

## 1. Mål och ägarens beslut

Mål (ägarens ord): man ska kunna lägga in nya rader med valfritt namn som syns
på fakturan; att skapa avtalsprodukter ska vara enkelt; varje kund ska
beräknas korrekt oavsett avtal, rabatter och kampanjer; UI:t ska förenklas.

Ägarens beslut:

| Fråga | Beslut |
|---|---|
| Månadsavgift | Alltid hel månad |
| Rabatt större än fakturan | Stannar på 0 kr |
| Arbetssätt | En gren, en PR i taget, en push och en CI-körning i slutet |
| Gamla avtal | Raderas i produktion och staging efter lista och ja; Ediel- och E2E-testbolag undantas |
| Manuella rader | Både per avtal och per faktura före godkännande |
| Samlad faktura, olika fakturaavgifter | Den högsta gäller, en per samlad faktura |
| Radering av de 12 avtalen i Gridex El AB | Ja, via kontrollerad funktion i PR2 |
| Framöver | Enkelt att radera ett oanvänt avtal eller arkivera ett använt; enkelt UI |
| Prioritet | Codex Ediel-arbete går först; minimera CI, PR:ar och köer |

Det finns inga kunder eller kundavtal i produktion.

## 2. Gjort

### PR1 — beräkningen (pushad i #1544, utkast, CI pausad)

Commits `113086a07`, `0aab1bf16`, `95c3de744`. Två oberoende granskningar: APPROVE.

- Egna rader når fakturan: frysta rader läses i både snake_case och camelCase;
  en oläsbar rad stoppar med fel i stället för att tyst försvinna
  (offert svarar 422).
- Rabatter: rätt antal hela månader, start vid avtalsstart eller nästa
  kalendermånad, engångsrabatt bara en gång, rätt beräkningsbas och moms,
  bas som avtalet saknar nekas.
- 0 kr-golv på den avrundade fakturan (exkl. och inkl. moms) i
  `finalizePricingPreview`; korrigeringskörningar kapas inte.
- Enhet och debiteringsfrekvens som inte passar ihop nekas vid sparning.

### PR3 del 1 — UI (lokalt, ej pushat)

Commits `d0dc07047` (pushad), `7ab820ba4`, `9d3783047`, `b8db692da` (lokala).
Två oberoende granskningar: APPROVE efter rättningar.

- Egna rader utan avancerat läge; varje rad är Avgift eller Rabatt; svenska
  etiketter; "Hur ofta" visar bara giltiga val; tekniska fält dolda; nya rader
  hel månad.
- Exempelfaktura för första månaden med samma motor som faktureringen,
  inkl. månads- och fakturaavgift.
- Avtalsformuläret i fem steg med stegmeny.
- Rättningar efter granskning: exempelfälten stoppar inte sparande; ett sparat
  prisalternativ skrivs inte över av standardläget; procentrad på saknad
  prisdel nekas vid sparning; ny "kr per händelse"-rad kan inte väljas;
  radtyp återställs vid byte rabatt → avgift.

### Utredning (lokalt, i minnesfilerna)

- Samlad faktura: bekräftat fel — en fakturaavgift per anläggning.
- Raderingslista: staging har bara testbolag (inget att radera); produktion har
  12 stängda/arkiverade avtal i Gridex El AB. Raderingen stoppas av databasens
  skydd; ingen ändring har gjorts i någon databas.

### Verifiering (senast)

- `npx tsc --noEmit -p .`: grön.
- ESLint på ändrade filer: grön.
- 36 berörda testfiler, 505 tester: gröna. Avtalstesterna 41/41.
- Hela vitest-sviten (vid PR1): enda fel är två Ediel DB01-filer som felar
  likadant på ren main.

### Ändrade filer på grenen (mot `91471dc7f`)

`lib/pricing/{snapshotComponents,priceSourceResolver,priceComponentCalculator,pricePreviewBuilder,contractPricingVersioning,commercialModel,offerQuote}.ts`,
nya `lib/pricing/{commercialComponentLabels,exampleInvoice}.ts`,
`app/admin/contracts/actions.ts`,
`components/admin/contracts/{CommercialPricingEditor,ContractOfferAdminForm}.tsx`,
tester `__tests__/contract-{pricing-chain,discount-billing,component-row-editor,example-invoice}.test.ts`.

## 3. Inte gjort och kvar

| # | Arbete | Typ | Väntar på | Filer (ungefär) |
|---|---|---|---|---|
| 1 | Skicka #1544: en push, markera klar, en CI-omkörning, normal merge via leveransägaren | Leverans | Ägarens klartecken (Codex-kö) | — |
| 2 | Spårbara fakturarader `customer_invoice_lines` (avtal, rad, komponent) | Migration | #1499, #1505 | migrering, `lib/pricing/engine.ts`, faktura-RPC |
| 3 | Manuella rader per avtal och per faktura före godkännande | Migration + UI | #1499, #1505 | migrering, fakturagranskning, kundkort |
| 4 | Enhetsspärren i `gridex_create_or_version_contract_pricing` saknar `sek_site_month`, `sek_year` | Migration | #1499, #1505 | migrering |
| 5 | Brytavgift och händelserader debiteras aldrig | Migration + motor | #1499, #1505 | motor, avtalshändelser |
| 6 | Samlad faktura: en fakturaavgift, den högsta | Migration | #1499, #1505 | `gridex_prepare_consolidated_invoice_v1` |
| 7 | Avstämning efter kapad rabatt kan återföra mer än som gavs | Motor/migration | PR2 | motor |
| 8 | Funktion "radera oanvänt avtal" (kontrollerad, i en transaktion) och körning på de 12 avtalen i Gridex El AB | Migration + drift | #1499, #1505; ägarens ja finns | migrering |
| 9 | Knappar Radera (oanvänt) och Arkivera (använt) med bekräftelse | UI | #8, #1522 | `app/admin/contracts/page.tsx` |
| 10 | Ta bort Prismotorns "Lägg till avgift", gamla tilläggsavgifter och legacy-fallback | UI/städ | #1522, #1489, #1525, #1546 | `app/admin/pricing/page.tsx`, kundregistrering |
| 11 | Visa kundens frysta rader på kundkortet | UI | #1546, #1525 | kundkort |
| 12 | Partner-API: avtal saknar prisunderlag | API | #1468, #1469 | partner-API |
| 13 | Extra avgifter från kundregistreringen försvinner | Fel (troligt) | #1525, #1546 | `app/admin/customers/*`, `CustomerIntakeForm.tsx` |
| 14 | Rabatt per kund fungerar inte | **Bekräftat 2026-12-19** (`claude/qb4-contract-pricing`): `prepareManualCanonicalBinding` (`lib/customer-contracts/db.ts`) lägger rabatten bara i kolumner och toppnivå, inte i `price_components`; resolvern läser bara frysta rader, så rabatten faktureras aldrig. Ej rättat: kräver regel för rabattens längd (formuläret saknar månader) och databasprov av bindnings-RPC:n | Ägarbeslut om längd; databasprov | `lib/customer-contracts/db.ts`, `ContractForms.tsx` |
| 15 | Kampanjfälten är bara etiketter | **Bekräftat 2026-12-19**: kampanjnamn, -kod och -version ändrar inte det frysta priset (likadant snapshot med och utan). Formulärtexten påstår att fakturering använder dem. Ej rättat: produktbeslut (koppla till rabatt eller märka som referens) | Ägarbeslut | `ContractForms.tsx` |
| 16 | Offert räknar anläggningsrader × antal, faktura per avtal; bevisa likhet eller rätta | Verifiering | PR2 | `offerQuote.ts`, `engine.ts` |
| 17 | Exemplet för mixavtal med 0 % spot/portfölj (nit) | **Klart lokalt** `6c139e2` | — | `exampleInvoice.ts`, `CommercialPricingEditor.tsx` |
| 18 | Menyändringar för avtal | UI | samordning `lib/admin/navigation.ts` | navigation |
| AVT-059 | Spärr mot separat fakturaavgift för el (P0) | **Klart lokalt** `9be8ff0`: kalkylatorn stoppar positiv fakturaavgift och rad per faktura i alla kanaler; sparning nekar fakturaavgift > 0, övrig avgift per faktura och egen rad per faktura eller per faktureringssätt. Ingen migrering. Kvar: kundkortets manuella avtal och intaget nekar först vid prissättning | — | `lib/pricing/electricityInvoiceFee.ts` m.fl. |
| AVT-060 | Rabattens slut i pristexten | **Klart lokalt** `92778db`: offertens pristext och frysta prisrader anger längd, startregel och "därefter ordinarie pris"; sista dag när leveransstart är känd. Kvar: portal/faktura (Web) | — | `contractPricingVersioning.ts`, `frozenPriceDisplay.ts` |

Föreslagen ordning: 1 → PR2 (2–8 och 16) → 9–11 → 12–15 → 17–18.

## 4. Samordningsregler (gäller alla agenter)

- Codex Ediel-arbete har företräde; starta ingen onödig CI. En push till en
  gren med öppen PR startar ca 20 körningar; en gren utan PR startar inga.
- En skrivare per fil. Filerna i avsnitt 2 ägs av grenen
  `claude/sweet-cerf-d80yxp` tills #1544 är mergad. Rör inte
  `app/admin/contracts/page.tsx` eller `villkorsandring/*` före #1522/#1489.
  Rör inte `manualReplyAssessment.ts` eller
  `manual-mail-automatic-ingestion.test.ts` (Codex).
- Ingen egen databasproducent; lokala tester endast. Databastest för PR2 görs
  hos befintlig producent eller i CI.
- Migreringar läggs efter #1499 (migreringar 709–722) och #1505.
- Kringgå aldrig databasens skydd (triggers, låsta versioner, stängda avtal).
- Inga etiketter, ingen `[skip ci]`, ingen blind omkörning (högst en).
- Normal merge via den seriella leveransägaren med två oberoende granskare;
  en medförfattare granskar inte sin egen slutversion.
- Rör inte `coverage.json`, `package.json` eller Ediel-ID.
- Samordning sker i #840 (#766 tar inte emot kommentarer).

## 5. Öppna frågor till ägaren

- När ska #1544 skickas (en push, en CI-körning) med hänsyn till Codex-kön?
- Ska prisböckerna (15) i Gridex El AB också bort? (Nu: nej.)
- Vem tar PR2 när #1499 och #1505 är mergade?
