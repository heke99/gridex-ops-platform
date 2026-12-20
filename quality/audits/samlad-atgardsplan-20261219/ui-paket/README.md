# UI-paket för låsta filer (QB9)

Ändringar i gränssnittet som hör till våra beslut men som inte kan göras på
`claude/quirky-bell-lr6qc0` eftersom filerna ingår i öppna PR:er (#1489, #1522,
#1537, #1544, #1565, #1567, #1174). Inget här är tillämpat på grenen.

- Bas: `claude/quirky-bell-lr6qc0` @ `37206650a0`.
- PR-huvuden som de andra patcharna bygger på (hämtade 2026-12-19):
  #1489 `e4ae22a9`, #1522 `9c5afaf6`, #1537 `950903f1`, #1544 `d0dc0704`,
  #1565 `4bd8133c`, #1567 `18d659ca`, #1174 `005c7dd5`.

## Filer

- `NN-namn.main.patch`: mot grenen (`git apply` i repots rot).
- `NN-namn.prN.patch`: samma ändring när PR N har mergats först. Filer som PR N
  äger är tagna från PR-huvudet, övriga från grenen. Finns bara när PR:ens
  version av en berörd fil skiljer sig från grenens. Saknas filen gäller
  `.main.patch` även efter PR N (PR:ens fil är lika med grenens).
- Tester som hör till en ändring ligger i samma patch, eftersom de bara blir
  gröna tillsammans med ändringen.

## Ordning och innehåll

| Nr | Patch | Vad | Låst av | Tester som bevisar | Kontroll |
|---|---|---|---|---|---|
| 01 | `01-adminpath-avsandare` | Lägger `/admin/company-settings/avsandare-och-f-skatt` i sökvägsregistret (`company.settings`) | #1565, #1567 (`lib/admin/adminPathAccess.ts`) | `__tests__/role-contract/pathRegistry.test.ts` (röd utan patchen) | `npx vitest run __tests__/role-contract/pathRegistry.test.ts` |
| 02 | `02-bolagskort-avsandare-lank` | Bolagskortet: formuläret under "1. Avsändare" ersätts med länk till Avsändare och F-skatt och texten om plattformens avsändare; texten om blockerade juridiska mejl rättas; oanvänd import tas bort | #1537, #1567 (`app/admin/companies/[id]/page.tsx`) | `__tests__/company-detail-disabled-email-readiness.test.ts` | `npx vitest run __tests__/company-detail-disabled-email-readiness.test.ts` |
| 03 | `03-bolagsinstallningar-avsandare-lank` | Bolagsinställningar: menylänk och kort till Avsändare och F-skatt | #1489, #1522 (`app/admin/company-settings/page.tsx`) | `__tests__/company-settings-feedback.test.ts` | `npx vitest run __tests__/company-settings-feedback.test.ts` |
| 04 | `04-portalfaktura-att-betala` | Portalens fakturasida: rubrikbelopp = `invoiceAmountDue` (belopp att betala efter avdrag på fakturan), etiketter från `lib/billing/creditDisplay`, avdragsrader via `PortalInvoiceCreditDeduction`; ingen kreditrad på originalet (QB8-1) | #1489, #1522 (`app/(portal-detail)/portal/fakturor/[id]/page.tsx`) | `__tests__/portal-invoice-payment-status.test.ts` (test-id `invoice-deduction-summary`) | `npx vitest run __tests__/portal-invoice-payment-status.test.ts` |
| 05 | `05-personalmeny-teckna-elavtal` | Personalmenyn på kundkortet: "Signera avtal" blir "Teckna elavtal" | #1174 (`app/admin/customers/[id]/layout.tsx`) | `__tests__/customer-card-signature-presentation.test.ts`; för #1174 även `__tests__/admin-customer-contract-shortcut-access.test.ts` | `npx vitest run __tests__/customer-card-signature-presentation.test.ts` |
| 06 | `06-fakturaavgift-bort-ur-formular` | Fakturaavgiften tas bort ur erbjudandeformuläret, kundkortets avtalsformulär (redigera, manuellt, mall), avtalskortet, kundregistreringen (fält, sammanfattning, förifyllning, typ), kundlistan, avtalskatalogen (rad och versionsjämförelse) och Mina sidor/avtal. Kundregistreringen nekar positiv avgift redan i valideringen med lagtexten | #1489, #1522, #1544 | `__tests__/qb9-locked-forms-no-invoice-fee.test.ts` (ny), `__tests__/contract-edit-feedback.test.ts`, `__tests__/customer-contracts-card-archive-link.test.ts`, `__tests__/portal-contract-binding-end.test.ts` | `npx vitest run __tests__/qb9-locked-forms-no-invoice-fee.test.ts __tests__/contract-edit-feedback.test.ts` |
| 07 | `07-manuell-rabatt-manader-och-kampanjtext` | Fältet "Rabattens längd (hela månader)" (`discount_months`) i kundkortets avtalsformulär; åtgärderna skickar `discountMonths` (redigering behåller lagrat värde när fältet saknas; fältet är förseglat efter signering); kampanjtexten i båda formulären säger att kampanj märker rabatten och inte ändrar priset. Läggs efter 06 | #1489, #1522 (ContractForms), #1489/#1522/#1544 (ContractOfferAdminForm) | `__tests__/qb9-manual-discount-months-form.test.ts` (ny) | `npx vitest run __tests__/qb9-manual-discount-months-form.test.ts` |
| 08 | `08-kontrollera-kund-lankar` | "Kontrollera kund" (`/admin/customers/match-reviews`) i båda menyerna; ansökans dubblettkort och läsvyn för externa ansökningar länkar till ärendet (`#arende-<id>`) i stället för till supporten; rollkontraktet får raderna | #1489, #1522 (`app/admin/website-applications/[id]/page.tsx`, `__tests__/role-contract/contract.ts`) | `__tests__/admin-website-application-copy.test.ts`, `__tests__/role-contract/*.test.ts` | `npx vitest run __tests__/role-contract __tests__/admin-website-application-copy.test.ts` |
| 09 | `09-kundkort-kommande-kredit` | Kundkortets flik Fakturering visar `CustomerPendingCreditCard` (kommande kredit) efter faktureringskortet, med kundens bolag och samma läsrätt | #1489, #1522 (`app/admin/customers/[id]/page.part-4.tsx`) | `__tests__/qb9-customer-card-pending-credit-wiring.test.ts` (ny, kopplingskontroll); kortets beteende i `__tests__/qb8-customer-pending-credit-card.test.ts` | `npx vitest run __tests__/qb9-customer-card-pending-credit-wiring.test.ts` |
| 10 | `10-match-review-contract-link` | Kundregistreringen skickar `contractId` till den delade registreringen (anläggningskontroll på avtalets mätpunkt); ansökans sida får länken "Kontrollera kund" och dubblettkortet länkar till öppet ärende via `matchReviewCaseHref`. Rör samma sida som 08: kontrollera mot 08 innan båda läggs på | #1489, #1522 (`app/admin/customers/actions.part-2.ts`, `app/admin/website-applications/[id]/page.tsx`) | `__tests__/match-review-case-link.test.ts` | `npx vitest run __tests__/match-review-case-link.test.ts` |
| 11 | `11-contract-signing-masked-pnr` | Signeringssidan visar maskerat personnummer med "Stämmer inte" (`SigningIdentityCheck`, `identityDisputeAction`); stoppvyn visas bara när kvittot bekräftar återkallad länk | #1489, #1522 (`app/sign/contract/[token]/page.tsx`) | `__tests__/contract-signing-identity-dispute.test.ts` | `npx vitest run __tests__/contract-signing-identity-dispute.test.ts` |
| 12 | `12-poa-purpose-text` | Signeringssidans fullmaktsruta listar vad fullmakten omfattar (från `lib/customers/poaPurposes.ts`). Rör samma sida som 11: lägg på efter 11 | #1489, #1522 (`app/sign/contract/[token]/page.tsx`) | `__tests__/poa-purpose-text.test.ts` | `npx vitest run __tests__/poa-purpose-text.test.ts` |
| 13 | `13-partner-poa-two-tenant-anchors` | Flyttade radankare för partnerfullmakt (`simple.ts`, `core.ts`) i tvåbolagsfixturen. Omgenererad 2026-12-19 (QB20): `getPoa` i `core.ts` står nu på rad 1003 (flyttad av den utgångna periodens ändring); flyttfullmaktsändringen flyttar inga ankare | #1489, #1522 (`quality/assurance/two-tenant-fixtures.json`) | `__tests__/two-tenant-matrix-manifest.test.ts` (röd utan patchen) | `npx vitest run __tests__/two-tenant-matrix-manifest.test.ts` |
| 14 | `14-move-out-poa-rights` | Ingen patch behövs. Flyttfullmaktens rättigheter (ägarbeslut 2026-12-19, migration `20261219590000`) och texter ligger i olåsta filer: `poaPurposes.ts`, `fullmaktPdf.ts` (layout 4), partnerns `poaScope.ts`/`openApi.ts`, registret, kundkortets juridiska kort. Låsta sidor visar bara fasta bytesomfattningar (`app/sign/contract/[token]/page.tsx` med `ONLINE_POA_SCOPES`) eller skapar inga flyttfullmakter (`app/admin/customers/[id]/document-actions.part-2.ts`, #1567) | – | `__tests__/partner-poa-rights.test.ts`, `__tests__/poa-purpose-text.test.ts`, `__tests__/site-process-move-out-authorization.test.ts` | – |
| 15 | `15-poa-followups` | Länk "Fullmakter" i portalens navigering | #1489, #1522 (`app/portal/layout.tsx`) | se paketets tester | `git apply --check` |
| 17 | `17-contract-terms` | Fält för uppsägning i dagar i kundkortets avtalsformulär, tolkning i åtgärden och typ | #1489, #1522 (`ContractForms.tsx`) | se paketets tester | `git apply --check` |
| 18 | `18-invoice-wave2` | Knappen "Ladda ner faktura (PDF)" på portalens fakturasida när frysta rader finns; kombineras med 04 (olika delar av sidan) | #1489, #1522 (`app/(portal-detail)/portal/fakturor/[id]/page.tsx`) | `__tests__/portal-invoice-scalar-retired-copy.test.ts` | `git apply --check` |
| 19 | `19-internal-dates` | Svensk dag i adminöversiktens avtalsslut, kundkortets analysdag och filnamn för aktörstestbevis | #1489, #1522 (`app/admin/page.tsx`, `app/admin/customers/[id]/page.part-4.tsx`) | `__tests__/qb20-internal-dates-locked.test.ts` (ingår) | `git apply --check` |
| 20 | `20-api-ops-parts` | Valfria fält `dynamic_price_consent` och `grid_agreement_holder` i webbens ansökningsschema | Ingen (tillämpad direkt 2026-12-20) | `__tests__/avt-087-091-094-website-application-route.test.ts` | — |
| 22 | ~~`22-grid-owner-full-poa`~~ | Borttagen 2026-12-20: filerna är olåsta och ändringen finns i grenen (vidareutvecklad av påminnelsearbetet, migration `20261219720000`); den följer med grenen till main | — | `__tests__/poa-grid-owner-full-fullmakt-{queue,send}.test.ts`, `poa-grid-owner-reminder-full-fullmakt.test.ts` | — |
| 23 | `23-binding-portal-select` | Portalens avtalsfråga läser faktisk/bekräftad leveransstart och `binding_start_basis`, så att bindningsslutet följer leveransstarten (`lib/customer-portal/db.ts`, `types.ts`) | #1489, #1522 | `__tests__/contract-binding-supply-start-*.test.ts` | — |
| 24 | `24-quarter-hour-consent` | Samtyckesrutan för kvartspris på signeringssidan, i `actions.part-2.ts`, intagsformuläret och `ContractForms.tsx` | #1489, #1522 (signeringssidan), #1567 | `__tests__/qb22-quarter-hour-*.test.ts` | Signeringssidans tester behöver följdändring, se nedan |
| 25 | `25-remainders` | Scopekontroll i `document-actions.part-2.ts`; `move_out` i portal-API:ts scopes-enum (källa och release 2026-12-19.1). Variant `.pr1567.patch` för #1567:s huvud | #1567 (OpenAPI-delen: olåst men utanför agentens filer) | `__tests__/admin-poa-upload-posted-scopes.test.ts`, `portal-poa-move-out-scopes.test.ts` | — |
| 26 | `26-sign-page-patch-tests` | Nya sidtester som bara kan köras med 11 och 24: sidan visar bara det maskerade personnumret, läst i kvittots eget bolag (två bolag), och samtyckesrutan för kvartspris när `required` är sant samt det registrerade samtycket efter signering. Läggs på efter hela serien | — (bara en ny testfil) | `__tests__/sign-contract-page-identity-and-price-consent.test.ts` | `npx vitest run __tests__/sign-contract-page-identity-and-price-consent.test.ts` |
| 28 | `28-contract-document-fields` | Personalens avtalsformulär: Kvartspris och Timpris, kampanjmånader, uppsägning i dagar, fast/förvaltad andel och portfölj för mixavtal, företrädare (namn, frivilligt personnummer) för företagskunder; kundkortet visar företrädaren. Staplad variant `28-…stacked-on-07-17.patch` efter 07 och 17 | #1489, #1522 | `__tests__/contract-document-actions.test.ts` | — |
| 29 | `29-contract-template-editor` | Registrerar avtalsmallssidorna `/admin/company-settings/avtalsmallar` och `/admin/company-settings/avtalsmallar/[product]/[kind]` under `company.settings`, och menyposten "Avtalsmallar" under Avtal & pris | #1565/#1567 (`adminPathAccess.ts`), #1489/#1522 (`role-contract/contract.ts`) | `__tests__/role-contract/*.test.ts`, `pathRegistry.test.ts` | Tillämpas efter 01; raden ligger intill 01:s rad |
| 30 | `30-signed-contract-access` | Kundkortet: "Signerat avtal (PDF)" för varje avtal (även avslutade), "Fullmakt (PDF)" per avtal och knappen "Skicka kopia till kunden" (bara med `canEdit` och arkiv bundet till avtalets hash); kundintaget mejlar kunden en kopia efter uppladdad signerad PDF; Mina sidor/avtal: "Ladda ner avtal (PDF)" (egen hunk, `app/portal/avtal/page.tsx`) | #1489, #1522 (`CustomerContractsCard.tsx`, `actions.part-2.ts`, `app/portal/avtal/page.tsx`) | `__tests__/customer-contracts-card-archive-link.test.ts`, `qb23-intake-signed-upload-copy.test.ts`, `qb23-portal-contract-pdf-link.test.ts` (ingår) | `npx vitest run __tests__/customer-contracts-card-archive-link.test.ts __tests__/qb23-intake-signed-upload-copy.test.ts __tests__/qb23-portal-contract-pdf-link.test.ts` |
| 31 | `31-contract-template-signing` | Avtalsmallar steg C. Signeringssidan: med ett fryst avtalsdokument på länken visas dokumentet med kryssrutorna i signeringsformuläret (`contract_checkbox`, dold `contract_document_sha256`), riskinformationen när dokumentet har samtyckesrutan och villkoren efter dokumentet; formulärets gamla rutor för fullmakt, samtycke och tidig start visas inte; efter signering visas dokumentet med rutorna som de signerades; ett dokument som inte går att läsa eller kontrollera visas inte och ger ingen knapp; en avvisning visas med samma text som signeringen gav (bara kända koder och registrets rutor). Personalens signeringssida: förhandsgranskningen (`ContractTemplateSendPanel`), anläggningsfälten i utskicksformuläret (`ContractSendFacilityFields`) och spärrat utskick när mallen saknar värden (utom adressen, som fylls i i formuläret) eller inte går att läsa. Sidtesterna får mockar för de nya beroendena. Staplad variant `31-…stacked.patch` efter hela serien (01–30 med de staplade varianterna): behåller 11:s personnummerkontroll synlig ovanför dokumentet, använder 24:s rubrik för riskinformationen och mockar det nya beroendet även i 26:s testfil. 07, 17 och 30 gick 2026-12-20 inte att lägga på rent mot grenen (krockar i `components/admin/customers/contracts/actions.ts`, `lib/customer-contracts/types.ts` och `CustomerContractsCard.tsx`, som 31 inte rör); den staplade varianten är byggd på serien med de filerna oförändrade | #1489, #1522 (båda sidorna, `customer-onboarding-final-audit-regression.test.ts`) | `__tests__/contract-template-signing-pages.test.ts` (ingår, röd utan patchen); dokumentdata och kontroller på grenen i `lib/customer-contracts/signingPageContractDocument.ts` (`__tests__/contract-template-signing-e2e.test.ts`) | `npx vitest run __tests__/contract-template-signing-pages.test.ts __tests__/sign-contract-page-*.test.ts __tests__/scenario-sign-poa-address-receipt.test.ts __tests__/customer-onboarding-final-audit-regression.test.ts` |

`lib/admin/navigation.ts` (08) och `components/admin/customers/contracts/actions.ts`
(07) är inte låsta men ligger i patcharna eftersom ändringen inte fungerar eller
testerna inte blir gröna utan de låsta delarna.

## Så tillämpas paketet

```bash
P=quality/audits/samlad-atgardsplan-20261219/ui-paket
for p in $(ls $P/*.main.patch | sort); do git apply --check "$p" && git apply "$p"; done
```

Efter en PR-merge: använd `.prN.patch` för de nummer som har en sådan, annars
`.main.patch`. Krockar två PR:er i samma fil (till exempel #1489 och #1522) är
deras versioner av filerna här lika, så `.pr1489` och `.pr1522` är utbytbara.

## Kontrollerat 2026-12-19

- `git apply --check` på ren kopia av `37206650a0`: varje `.main.patch` för sig
  och alla nio i följd. Resultatet i följd är byte för byte lika med
  arbetskopian där testerna kördes.
- `.prN.patch` är framtagna på PR-huvudets filer: 01, 02, 08 med `git apply`
  (01, 02) eller `patch --fuzz` (08, granskad för hand); 05 för #1174 och 06 för
  ContractOfferAdminForm handskrivna eftersom raderna skiljer sig; 07 ovanpå
  respektive `06.prN`. PR #1174:s egen test kördes grön med dess layout plus
  patchen.
- Med alla nio patchar tillämpade på `37206650a0`: 84 testfiler som rör de
  ändrade filerna (inklusive `__tests__/role-contract/` och `qb8-*`), 1691 tester
  gröna; `npm run typecheck` och `tsc --noEmit -p tsconfig.tests.json` utan fel.
- 07 läser `discount_months` med en smal typomvandling, eftersom
  `CustomerContractRow` i `lib/customer-contracts/db.ts` saknar kolumnen
  (raden läses med `select("*")`). Avtalsagenten kan lägga till fältet i typen.
- Spärren för servicerollen: 2332 anrop (gräns 2336).

## Kunde inte förberedas här

- `lib/customer-contracts/frozenPriceDisplay.ts` (#1537): ingen ändring behövs.
  Filen används bara via `lib/customer-contracts/customerPriceText.ts`, som redan
  tar bort fakturaavgiften.
- `app/admin/customers/actions.part-2.ts`/`part-3.ts`, `actionState.ts`: ingen
  ändring behövs. Kundregistreringen nekar positiv avgift i valideringen (06) och
  `buildIntakePriceSnapshot`; fältnamnet ligger kvar för äldre klienter och
  CSV-import.
- `app/admin/contracts/page.tsx` rad 704 (`invoice_fee_missing`) behålls: koden
  kan fortfarande komma från databasens beredskapskontroll.
- H36 F013 (kompletteringar från läs-/fakturakonton), H20 (avtalsbehörighet per
  bolag) och H53 är behörighetslogik och migrationer, inte gränssnitt; de ingår
  inte här.

### Ordning och staplade varianter (2026-12-20)

Varje `.main.patch` gäller var för sig mot grenen. Tillämpas alla i nummerordning (01–25, utom 17b, 20 och 22 som redan finns i grenen) krockar 10 med 08, 17 med 07 och 24 med 11. Använd då `10-…stacked.patch`, `17-…stacked.patch` och `24-…stacked.patch`, som bygger på de föregående patcharna. Hela serien gav ren typkontroll.

Signeringssidans tester (`sign-contract-page-E02/E04/E06/E07`, `scenario-sign-poa-address-receipt`, `ops-1711-74-sign-outcome-unknown`, `signature-receipt-read-error`, `sign-contract-page-binding-button`, `sign-contract-page-early-start`, `e01-k15-no-platform-contact`) är följdändrade på grenen: de mockar `server-only`, `@/lib/customer-contracts/signingIdentity` (ingen identitet att visa, så sidans databasanrop är oförändrade) och har `loadOnlineSignaturePriceConsent` och `ONLINE_POA_SCOPES` i `onlineSigning`-mocken. De går igenom både utan patchar och med hela serien. Positiva tester för 11 och 24 på sidan finns i patch 26.

### 30 (2026-12-20)

Bygger på grenens QB23-delar: `lib/customer-contracts/signedContractAccess.ts`,
`SendSignedContractCopyForm.tsx`, `lib/customer-contracts/signedContractCopy.ts` och
routen `app/portal/avtal/[contractId]/pdf/route.ts`. Patchen har tre delar i följd:
kundkortet (kort och test), kundintaget (`uploadCustomerIntakeDocuments` och test)
och portalsidan (sida och test). Portalsidan läser inget nytt; länken visas när
avtalet har `signed_at`, och routen kontrollerar kund, bolag och hash.
Intagets kopia laddas med dynamisk import, så att åtgärdsfasaden inte får något
`server-only`-beroende när modulen läses in. Den har samma nyckel (avtal +
dokumenthash) som kopian vid uppladdning när avtalet skapas, så kunden får aldrig
två kopior.

Gäller både ensam mot grenen och efter hela serien (01–26 med de staplade
varianterna). Typkontrollen är ren i båda fallen. Med hela serien fallerar 20 tester
i `__tests__/customer-onboarding-final-audit-regression.test.ts`, med eller utan 30
(`Unexpected test dependency @/lib/pricing/quarterHourPriceConsent`, från 24).
