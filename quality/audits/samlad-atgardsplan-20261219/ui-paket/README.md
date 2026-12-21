# UI-paket för låsta filer (QB9, ombyggt QB23)

Ändringar i gränssnittet som hör till våra beslut men som inte kan göras på
`claude/quirky-bell-lr6qc0`, eftersom filerna ingår i öppna PR:er eller skrivs av en
annan agent just nu. Inget här är tillämpat på grenen.

- Bas: `claude/quirky-bell-lr6qc0` @ `12739e58d7` (grenen efter merge av origin/main
  `048577ec46`). Ombyggt 2026-12-20 (QB23); förra basen var `37206650a0`.
- Låslista hämtad 2026-12-20 enbart med GET: `gh api
  repos/heke99/gridex-ops-platform/pulls?state=open&per_page=100&page=N` och
  `…/pulls/<nr>/files?per_page=100&page=N`, med antalet filer kontrollerat mot
  `changed_files` för varje PR. 113 öppna PR:er och 935 låsta filer. #1567, #1571,
  #1581 och #1583 är mergade.
- PR-huvuden som låser filer i paketet (hämtade 2026-12-20): #1489 `e4ae22a9`,
  #1522 `9c5afaf6`, #1537 `950903f1`, #1480 `fc9f7bdd`, #1427 `0362e62d`,
  #1505 `f0c9821b`, #1174 `005c7dd5`, #1565 `4bd8133c`, #1544 `d0dc0704`. Huvudena
  för #1565 och #1544 finns redan i grenen (#1565 via main), så de PR:erna är bara
  formellt öppna. Deras filer räknas ändå som låsta.

## Klasser

- **(a) finns redan i grenen:** ändringen kom med main eller finns redan i likvärdig
  form (`git apply -R --check` eller läsning av koden). Patchfilen är borttagen och
  raden struken.
- **(b) tillämpbar nu:** ingen fil är låst av en öppen PR och ingen står på en annan
  agents fillista. En sådan patch läggs på grenen som egen commit. Ingen patch hamnade
  här 2026-12-20: 25 rör kundkortets uppladdningsåtgärd, som en annan agent skriver, och
  26 blir grön först med 11 och 24.
- **(c) fortfarande låst:** `.main.patch` är omgenererad mot `12739e58d7`, och
  `git apply --check` går igenom på grenen.

## Filer

- `NN-namn.main.patch` gäller mot grenen, var för sig (`git apply` i repots rot).
- `NN-namn.stacked.patch` (för 28 heter den `…stacked-on-07-17.patch`) är samma ändring
  ovanpå alla föregående patchar i ordningen nedan.
- `NN-namn.prN.patch` är samma ändring när PR N har mergats först. En sådan variant
  finns bara för öppna PR:er vars version av en berörd fil skiljer sig från grenens.
  Den är byggd mot PR-huvudet sammanslaget med grenen (`git merge --no-commit
  <huvud>` i en skrapkopia), och testerna är körda där. #1174 har ingen gemensam
  historik med grenen, så `05.pr1174` är byggd mot PR-huvudets egna filer.
  - #1489, #1522: när PR-huvudet slås ihop med grenen blir varje berörd fil
    densamma som grenens, eftersom PR:ernas ändringar i dessa filer redan finns där.
    Alla `.pr1489`- och `.pr1522`-varianter är därför borttagna.
  - #1544, #1565: huvudena finns redan i grenen, och #1567 är mergad. Deras varianter
    är borttagna.
  - #1480: PR:ens version av bolagskortet är lika med grenens.
  - #1427: sammanslagningen ger konflikt i fixturen (ADM-09) och i
    `quality/assurance/two-tenant-matrix.md` (GitHub visar också `dirty`). Därför finns
    ingen variant. 13:s hunkar ligger utanför konflikten.
- Tester som hör till en ändring ligger i samma patch, eftersom de blir gröna först
  tillsammans med ändringen.

## Ordning (hela serien)

`01 02 03 04 05 06 07 08 09 10s 11 12 13s 15 17 18 19 23 24s 25 26 28s 29s 30s`, där
`s` betyder den staplade varianten. 17b, 20 och 22 finns redan i grenen, och 14 har ingen
patch.

```bash
P=quality/audits/samlad-atgardsplan-20261219/ui-paket
for n in 01 02 03 04 05 06 07 08 09 10s 11 12 13s 15 17 18 19 23 24s 25 26 28s 29s 30s; do
  case $n in *s) f=$(ls $P/${n%s}-*.stacked*.patch);; *) f=$(ls $P/$n-*.main.patch);; esac
  git apply --check "$f" && git apply "$f" || { echo "stopp vid $n"; break; }
done
```

## Kontrollerat 2026-12-20 (QB23, bas `12739e58d7`)

- Varje `.main.patch` för sig: `git apply --check` går igenom på `12739e58d7` (23 st).
  Radens tester är körda i en skrapkopia (aldrig i arbetskopian) med
  `npx vitest run … --maxWorkers=2`. Utfallet står i kolumnen Kontroll.
- Hela serien i ordning med de staplade varianterna: 117 testfiler som rör de ändrade
  filerna (bland dem `two-tenant-matrix-manifest`, `role-contract/*` och
  `customer-onboarding-final-audit-regression`), 1646 tester gröna. Båda typkontrollerna
  är utan fel: `tsc --noEmit -p tsconfig.tests.json` och
  `tsc --noEmit -p tsconfig.app.json --incremental false`, körda med `flock` och
  `--max-old-space-size=11000`.
- Två av dessa tester är röda på grenen utan patchar. `two-tenant-matrix-manifest`
  har 14 flyttade ankare, som 13 rättar. `role-contract/pathRegistry` saknar sidorna
  avsandare-och-f-skatt och avtalsmallar, som rättas först när både 01 och 29 är pålagda.
- Texten under tabellen gäller den förra basen `37206650a0` och är historik. Det gäller
  stycket om olåsta filer (07 rör inte längre `actions.ts`) och avsnitten "Så tillämpas
  paketet", "Kontrollerat 2026-12-19", "Ordning och staplade varianter (2026-12-20)" och
  "30 (2026-12-20)". Ordningen och kontrollerna ovan gäller.

## Ordning och innehåll

| Nr | Patch | Vad | Låst av | Tester som bevisar | Kontroll |
|---|---|---|---|---|---|
| 01 | `01-adminpath-avsandare` | Lägger `/admin/company-settings/avsandare-och-f-skatt` i sökvägsregistret (`company.settings`) | **(c)** #1565 (`lib/admin/adminPathAccess.ts`); låset är formellt, eftersom huvudet redan finns i grenen. `.pr1565` och `.pr1567` är borttagna | `__tests__/role-contract/pathRegistry.test.ts` (röd på grenen, grön med 01 + 29) | `git apply --check` OK. `npx vitest run __tests__/role-contract`: med 01 + `29-…stacked` 561/561 gröna; 01 ensam 10/11 (kvar är avtalsmallarna, som 29 lägger till) |
| 02 | `02-bolagskort-avsandare-lank` | Bolagskortet: formuläret under "1. Avsändare" ersätts med länk till Avsändare och F-skatt och texten om plattformens avsändare; texten om blockerade juridiska mejl rättas; oanvänd import tas bort | **(c)** #1537, #1480 (`app/admin/companies/[id]/page.tsx`). #1480:s version är lika med grenens. `.pr1537` är omgenererad (bara radförskjutning) och `.pr1567` borttagen | `__tests__/company-detail-disabled-email-readiness.test.ts` | `git apply --check` OK; 8/8 gröna. `.pr1537` efter `git merge --no-commit 950903f183`: 9/9 gröna (med #1537:s `tenant-legal-override-identity`) |
| 03 | `03-bolagsinstallningar-avsandare-lank` | Bolagsinställningar: menylänk och kort till Avsändare och F-skatt | **(c)** #1489, #1522 (`app/admin/company-settings/page.tsx`) | `__tests__/company-settings-feedback.test.ts` | `git apply --check` OK; 10/10 gröna |
| 04 | `04-portalfaktura-att-betala` | Portalens fakturasida: rubrikbelopp = `invoiceAmountDue` (belopp att betala efter avdrag på fakturan), etiketter från `lib/billing/creditDisplay`, avdragsrader via `PortalInvoiceCreditDeduction`; ingen kreditrad på originalet (QB8-1) | **(c)** #1489, #1522 (`app/(portal-detail)/portal/fakturor/[id]/page.tsx`) | `__tests__/portal-invoice-payment-status.test.ts` (test-id `invoice-deduction-summary`) | `git apply --check` OK; 24/24 gröna |
| 05 | `05-personalmeny-teckna-elavtal` | Personalmenyn på kundkortet: "Signera avtal" blir "Teckna elavtal" | **(c)** #1174 (`app/admin/customers/[id]/layout.tsx`). #1174 saknar gemensam historik med grenen och har konflikt mot main, så `.pr1174` gäller PR-huvudets egna filer | `__tests__/customer-card-signature-presentation.test.ts`; för #1174 `__tests__/admin-customer-contract-shortcut-access.test.ts` | `git apply --check` OK; 7/7 gröna. `.pr1174` på PR-huvudets layout och test: 9/9 gröna |
| 06 | `06-fakturaavgift-bort-ur-formular` | Fakturaavgiften tas bort ur erbjudandeformuläret, kundkortets avtalsformulär (redigera, manuellt, mall), avtalskortet, kundregistreringen (fält, sammanfattning, förifyllning, typ), kundlistan, avtalskatalogen (rad och versionsjämförelse) och Mina sidor/avtal. Kundregistreringen nekar positiv avgift redan i valideringen med lagtexten. Flyttar CON-01:s ankare i `app/admin/contracts/page.tsx`, som `13-…stacked` rättar | **(c)** #1489, #1522 (alla tio källfiler), #1544 (`ContractOfferAdminForm.tsx`, formellt). `.pr1489`, `.pr1522` och `.pr1544` är borttagna | `__tests__/qb9-locked-forms-no-invoice-fee.test.ts` (ny), `__tests__/contract-edit-feedback.test.ts`, `__tests__/customer-contracts-card-archive-link.test.ts`, `__tests__/portal-contract-binding-end.test.ts` | `git apply --check` OK; 4 filer, 55/55 gröna |
| 07 | `07-manuell-rabatt-manader-och-kampanjtext` | Fältet "Rabattens längd (hela månader)" (`discount_months`) i kundkortets avtalsformulär; kampanjtexten i båda formulären säger att kampanj märker rabatten och inte ändrar priset. Åtgärdsdelen finns redan i grenen och är borttagen ur patchen: `discountMonths` i `components/admin/customers/contracts/actions.ts`, förseglat fält, och redigering som behåller lagrat värde. Läggs efter 06 | **(c)** #1489, #1522 (`ContractForms.tsx`, `ContractOfferAdminForm.tsx`), #1544 (formellt). Varianterna är borttagna | `__tests__/qb9-manual-discount-months-form.test.ts` (ny) | `git apply --check` OK. Med 06 + 07: 5 filer, 83/83 gröna. 07 ensam: 1 röd, eftersom fakturaavgiftsfältet tas bort först av 06 |
| 08 | `08-kontrollera-kund-lankar` | "Kontrollera kund" (`/admin/customers/match-reviews`) i båda menyerna; ansökans dubblettkort och läsvyn för externa ansökningar länkar till ärendet (`#arende-<id>`) i stället för till supporten; rollkontraktet får raderna | **(c)** #1489, #1522 (`app/admin/website-applications/[id]/page.tsx`, `__tests__/role-contract/contract.ts`). Varianterna är borttagna | `__tests__/admin-website-application-copy.test.ts`, `__tests__/role-contract/*.test.ts` | `git apply --check` OK; 578/579 gröna. Den röda är `pathRegistry`, som är röd redan på grenen och rättas av 01 + 29 |
| 09 | `09-kundkort-kommande-kredit` | Kundkortets flik Fakturering visar `CustomerPendingCreditCard` (kommande kredit) efter faktureringskortet, med kundens bolag och samma läsrätt | **(c)** #1489, #1522 (`app/admin/customers/[id]/page.part-4.tsx`) | `__tests__/qb9-customer-card-pending-credit-wiring.test.ts` (ny, kopplingskontroll); kortets beteende i `__tests__/qb8-customer-pending-credit-card.test.ts` | `git apply --check` OK; 14/14 gröna |
| 10 | `10-match-review-contract-link` | Kundregistreringen skickar `contractId` till den delade registreringen (anläggningskontroll på avtalets mätpunkt); ansökans sida får länken "Kontrollera kund" och dubblettkortet länkar till öppet ärende via `matchReviewCaseHref`. Rör samma sida som 08, så i serien används `10-…stacked` | **(c)** #1489, #1522 (`app/admin/customers/actions.part-2.ts`, `app/admin/website-applications/[id]/page.tsx`) | `__tests__/match-review-case-link.test.ts` | `git apply --check` OK; 3/3 gröna |
| 11 | `11-contract-signing-masked-pnr` | Signeringssidan visar maskerat personnummer med "Stämmer inte" (`SigningIdentityCheck`, `identityDisputeAction`); stoppvyn visas bara när kvittot bekräftar återkallad länk | **(c)** #1489, #1522 (`app/sign/contract/[token]/page.tsx`). Varianterna är borttagna | `__tests__/contract-signing-identity-dispute.test.ts` och signeringssidans tio följdändrade tester | `git apply --check` OK; 11 filer, 52/52 gröna |
| 12 | `12-poa-purpose-text` | Signeringssidans fullmaktsruta listar vad fullmakten omfattar (från `lib/customers/poaPurposes.ts`). Rör samma sida som 11: lägg på efter 11 | **(c)** #1489, #1522 (`app/sign/contract/[token]/page.tsx`) | `__tests__/poa-purpose-text.test.ts` och signeringssidans tester | `git apply --check` OK; 11 filer, 64/64 gröna |
| 13 | `13-partner-poa-two-tenant-anchors` | Flyttade radankare i tvåbolagsfixturen. Omgenererad 2026-12-20 (QB23): partnerfullmakt (`simple.ts`, `core.ts`) och STP-raderna; `core.ts` står nu på raderna 149, 299 och 1045 (`getPoa`). `13-…stacked` flyttar dessutom CON-01:s två ankare i `app/admin/contracts/page.tsx`, eftersom 06 flyttar dem | **(c)** #1427, #1489, #1505, #1522 (`quality/assurance/two-tenant-fixtures.json`). `.pr1505` är byggd mot grenen + #1505 (samma hunkar). Ingen `.pr1427`, eftersom sammanslagningen ger konflikt. `.pr1489` och `.pr1522` är borttagna | `__tests__/two-tenant-matrix-manifest.test.ts` (röd på grenen: 14 ankare) | `git apply --check` OK; 10/10 gröna. `.pr1505` efter `git merge --no-commit f0c9821ba9`: 10/10 gröna |
| 14 | `14-move-out-poa-rights` | Ingen patch behövs. Flyttfullmaktens rättigheter (ägarbeslut 2026-12-19, migration `20261222590000`) och texter ligger i olåsta filer: `poaPurposes.ts`, `fullmaktPdf.ts` (layout 4), partnerns `poaScope.ts`/`openApi.ts`, registret, kundkortets juridiska kort. Låsta sidor visar bara fasta bytesomfattningar (`app/sign/contract/[token]/page.tsx` med `ONLINE_POA_SCOPES`) eller skapar inga flyttfullmakter (`app/admin/customers/[id]/document-actions.part-2.ts`) | – (ingen patch) | `__tests__/partner-poa-rights.test.ts`, `__tests__/poa-purpose-text.test.ts`, `__tests__/site-process-move-out-authorization.test.ts` | – |
| 15 | `15-poa-followups` | Länk "Fullmakter" i portalens navigering | **(c)** #1489, #1522 (`app/portal/layout.tsx`) | Portallayoutens tester: `portal-layout-claim-link-not-found`, `scenario-portal-layout-active-company`, `e01-k15-portal-layout-contact`, `portal-invoice-detail-not-found-status` | `git apply --check` OK; 4 filer, 12/12 gröna |
| 17 | `17-contract-terms` | Fält för uppsägning i dagar i kundkortets avtalsformulär och visning i livscykelrutan. Tolkningen i åtgärden och typen (`notice_days`) finns redan i grenen och är borttagna ur patchen. `17-…stacked` behövs inte längre och är borttagen | **(c)** #1489, #1522 (`components/admin/customers/contracts/ContractForms.tsx`) | Formulärens tester `contract-edit-feedback`, `customer-contracts-card-archive-link`, `contract-signing-site-readiness` och `contract-document-actions`; fältet prövas i 28:s `contract-document-fields-form` | `git apply --check` OK; 4 filer, 101/101 gröna |
| 17b | ~~`17b-contract-terms-documents`~~ | Borttagen 2026-12-20: hela ändringen (juridisk part i mejl, `onlineSigning.ts`, `customerApplicationCommunication.ts`) finns i grenen | **(a)** | `__tests__/company-email-context-legal-party.test.ts` | `git apply -R --check` OK före borttagningen |
| 18 | `18-invoice-wave2` | Knappen "Ladda ner faktura (PDF)" på portalens fakturasida när frysta rader finns; kombineras med 04 (olika delar av sidan) | **(c)** #1489, #1522 (`app/(portal-detail)/portal/fakturor/[id]/page.tsx`) | `__tests__/portal-invoice-scalar-retired-copy.test.ts` (och `portal-invoice-payment-status`, `portal-invoice-detail-not-found-status`) | `git apply --check` OK; 3 filer, 67/67 gröna |
| 19 | `19-internal-dates` | Svensk dag i adminöversiktens avtalsslut, kundkortets analysdag och filnamn för aktörstestbevis | **(c)** #1489, #1522 (`app/admin/page.tsx`, `app/admin/customers/[id]/page.part-4.tsx`). Aktörstestbevisens sex routes är olåsta men ligger kvar i patchen | `__tests__/qb20-internal-dates-locked.test.ts` (ingår) | `git apply --check` OK; 10/10 gröna |
| 20 | ~~`20-api-ops-parts`~~ | Valfria fält `dynamic_price_consent` och `grid_agreement_holder` i webbens ansökningsschema. Tillämpad direkt 2026-12-20; patchfilen är borttagen | **(a)** | `__tests__/avt-087-091-094-website-application-route.test.ts` | `git apply -R --check` OK före borttagningen |
| 22 | ~~`22-grid-owner-full-poa`~~ | Borttagen 2026-12-20: filerna är olåsta och ändringen finns i grenen (vidareutvecklad av påminnelsearbetet, migration `20261222720000`); den följer med grenen till main | **(a)** | `__tests__/poa-grid-owner-full-fullmakt-{queue,send}.test.ts`, `poa-grid-owner-reminder-full-fullmakt.test.ts` | — |
| 23 | `23-binding-portal-select` | Portalens avtalsfråga läser faktisk/bekräftad leveransstart och `binding_start_basis`, så att bindningsslutet följer leveransstarten (`lib/customer-portal/db.ts`, `types.ts`) | **(c)** #1489, #1522 (`lib/customer-portal/db.ts`) | `__tests__/contract-binding-supply-start-{readers,sql,store}.test.ts` | `git apply --check` OK; 3 filer, 37/37 gröna |
| 24 | `24-quarter-hour-consent` | Samtyckesrutan för kvartspris på signeringssidan, i `actions.part-2.ts`, intagsformuläret och `ContractForms.tsx`. Följdändrar `__tests__/customer-onboarding-final-audit-regression.test.ts` med en stubbe för `@/lib/pricing/quarterHourPriceConsent`, så att de 20 tester som tidigare blev röda där nu är gröna. Rör signeringssidan som 11, så i serien används `24-…stacked` | **(c)** #1489, #1522 (signeringssidan, `actions.part-2.ts`, intaget, `CustomerIntakeForm.tsx`, `ContractForms.tsx`, onboardingtestet) | `__tests__/quarter-hour-price-consent-{documents,partner-route,sql}.test.ts`, signeringssidans tester, `customer-onboarding-final-audit-regression` | `git apply --check` OK; 17 filer, 218/218 gröna |
| 25 | `25-remainders` | Scopekontroll i `document-actions.part-2.ts`; `move_out` i portal-API:ts scopes-enum (källa och release 2026-12-19.1) | **(c)** Ingen öppen PR (#1567 är mergad och `.pr1567` borttagen). Men `app/admin/customers/[id]/document-actions.part-2.ts` är kundkortets uppladdningsåtgärd, som en annan agent skriver nu. OpenAPI-delen är olåst | `__tests__/admin-poa-upload-posted-scopes.test.ts`, `portal-poa-move-out-scopes.test.ts` | `git apply --check` OK; 9/9 gröna |
| 26 | `26-sign-page-patch-tests` | Nya sidtester som bara kan köras med 11 och 24: sidan visar bara det maskerade personnumret, läst i kvittots eget bolag (två bolag), och samtyckesrutan för kvartspris när `required` är sant samt det registrerade samtycket efter signering | **(c)** Ingen låst fil (bara en ny testfil), men testet kräver 11 och 24 (#1489, #1522) | `__tests__/sign-contract-page-identity-and-price-consent.test.ts` | `git apply --check` OK; grön i hela serien |
| 28 | `28-contract-document-fields` | Personalens avtalsformulär: Kvartspris och Timpris, kampanjmånader, uppsägning i dagar, fast/förvaltad andel och portfölj för mixavtal, företrädare (namn, frivilligt personnummer) för företagskunder; kundkortet visar företrädaren. `.main` innehåller också 07:s rabattfält och 17:s dagfält. Den staplade varianten `28-…stacked-on-07-17.patch` läggs efter hela serien till och med 26 | **(c)** #1489, #1522 (`ContractForms.tsx`, `CustomerContractsCard.tsx`) | `__tests__/contract-document-fields-form.test.ts` (ingår), `__tests__/contract-document-actions.test.ts` och formulärens tester | `git apply --check` OK; 5 filer, 104/104 gröna |
| 29 | `29-contract-template-editor` | Registrerar avtalsmallssidorna `/admin/company-settings/avtalsmallar` och `/admin/company-settings/avtalsmallar/[product]/[kind]` under `company.settings`, och menyposten "Avtalsmallar" under Avtal & pris. `.main` gäller nu ensam mot grenen; `29-…stacked` läggs efter 01, eftersom raden ligger intill 01:s | **(c)** #1565 (`lib/admin/adminPathAccess.ts`, formellt), #1489, #1522 (`__tests__/role-contract/contract.ts`) | `__tests__/role-contract/*.test.ts`, `pathRegistry.test.ts` | `git apply --check` OK. Ensam 559/560 gröna (`pathRegistry` kräver även 01). Med 01 + `29-…stacked`: 561/561 gröna |
| 30 | `30-signed-contract-access` | Kundkortet: "Signerat avtal (PDF)" för varje avtal (även avslutade), "Fullmakt (PDF)" per avtal och knappen "Skicka kopia till kunden" (bara med `canEdit` och arkiv bundet till avtalets hash); kundintaget mejlar kunden en kopia efter uppladdad signerad PDF; Mina sidor/avtal: "Ladda ner avtal (PDF)" (egen hunk, `app/portal/avtal/page.tsx`). `30-…stacked` läggs efter 28, eftersom båda lägger importer och läsningar i `CustomerContractsCard.tsx`. Där mockar testet 28:s `loadManualContractFormOptions` | **(c)** #1489, #1522 (`CustomerContractsCard.tsx`, `actions.part-2.ts`, `app/portal/avtal/page.tsx`) | `__tests__/customer-contracts-card-archive-link.test.ts`, `qb23-intake-signed-upload-copy.test.ts`, `qb23-portal-contract-pdf-link.test.ts` (ingår) | `git apply --check` OK; 3 filer, 17/17 gröna. `30-…stacked` i serien med 28:s test: 20/20 gröna |
| 31 | `31-contract-template-signing` | Avtalsmallar steg C. Signeringssidan: med ett fryst avtalsdokument på länken visas dokumentet med kryssrutorna i signeringsformuläret (`contract_checkbox`, dold `contract_document_sha256`), riskinformationen när dokumentet har samtyckesrutan och villkoren efter dokumentet; formulärets gamla rutor för fullmakt, samtycke och tidig start visas inte; efter signering visas dokumentet med rutorna som de signerades; ett dokument som inte går att läsa eller kontrollera visas inte och ger ingen knapp; en avvisning visas med samma text som signeringen gav (bara kända koder och registrets rutor). Personalens signeringssida: förhandsgranskningen (`ContractTemplateSendPanel`), anläggningsfälten i utskicksformuläret (`ContractSendFacilityFields`) och spärrat utskick när mallen saknar värden (utom adressen, som fylls i i formuläret) eller inte går att läsa. Sidtesterna får mockar för de nya beroendena. Staplad variant `31-…stacked.patch` efter hela serien (01–30 med de staplade varianterna): behåller 11:s personnummerkontroll synlig ovanför dokumentet, använder 24:s rubrik för riskinformationen och mockar det nya beroendet även i 26:s testfil. 07, 17 och 30 gick 2026-12-20 inte att lägga på rent mot grenen (krockar i `components/admin/customers/contracts/actions.ts`, `lib/customer-contracts/types.ts` och `CustomerContractsCard.tsx`, som 31 inte rör); den staplade varianten är byggd på serien med de filerna oförändrade | #1489, #1522 (båda sidorna, `customer-onboarding-final-audit-regression.test.ts`) | `__tests__/contract-template-signing-pages.test.ts` (ingår, röd utan patchen); dokumentdata och kontroller på grenen i `lib/customer-contracts/signingPageContractDocument.ts` (`__tests__/contract-template-signing-e2e.test.ts`) | `npx vitest run __tests__/contract-template-signing-pages.test.ts __tests__/sign-contract-page-*.test.ts __tests__/scenario-sign-poa-address-receipt.test.ts __tests__/customer-onboarding-final-audit-regression.test.ts` |
| 32 | `32-contract-renewal-notices` | Förlängningar och avtalsslut (QB23): registrerar `/admin/contracts/forlangningar` under `contracts.catalog` (sökvägsregistret och rollkontraktets rader som Villkorsändring), menyposten "Förlängningar" i båda menyerna, den dagliga körningen `/api/cron/contracts/renewal-notices` (`39 5 * * *`) i `vercel.json` och driftbokens cronmatris, samt de två nya routerna i `scripts/ediel-rule-traced-routes.json`. Ett radsammanhang, så den går att lägga på efter 01 | #1565 (`adminPathAccess.ts`), #1522 (`role-contract/contract.ts`), #1550 (`vercel.json`, `docs/production-runbook.md`), #1563 (`ediel-rule-traced-routes.json`); `navigation.ts` olåst men följer rollkontraktet | `__tests__/role-contract/*.test.ts` (sökvägsregistret är rött utan patchen), `vercel-cron-routes.test.ts`, `production-runbook-cron-matrix.test.ts`, `node scripts/ediel-rule-route-tracing.cjs` | `git apply --check` och `npx vitest run __tests__/role-contract __tests__/vercel-cron-routes.test.ts __tests__/production-runbook-cron-matrix.test.ts` |
| 33 | `33-verified-sender-all-customer-mail` | Ägarbeslut 2026-12-20 ("Alla kundmejl"): kundmejl går bara från bolagets verifierade domän. Automatisk signeringslänk: stoppad avsändare (regelns fel eller databasens signeringsspärr) ger `needs_review` med verifieringsbesked, och en länk som utskickskön håller (`blocked_tenant_state`) visas som väntande, inte skickad; övriga fel är fortfarande `failed`. Bolagskortet: bannern `VerifiedSenderRequiredBanner` (antal väntande mejl, länk till `#email-domänverifiering`) överst i e-postdelen, och texterna om plattformens avsändare rättas. Tre sidtester mockar bannern (asynkron serverkomponent med eget test). Bygger på grenens QB23-filer (`lib/email/verifiedSenderRule.ts`, `components/admin/email/VerifiedSenderRequiredBanner.tsx`). `.main.patch` krockar med 02 i bolagskortets domäntext. `33-…stacked` läggs sist, efter 30s, och ersätter också 02:s och 03:s text "Tills domänen är verifierad skickas alla kundmejl, även juridiska, från plattformens avsändare …" och deras testpåståenden | **(c)** #1489, #1522 (`lib/customer-contracts/autoSendSigningLink.ts`; i `33-…stacked` även `app/admin/company-settings/page.tsx`), #1537, #1480 (`app/admin/companies/[id]/page.tsx`). Sammanslagning med #1489, #1522 eller #1480 ger grenens filer, och efter `git merge --no-commit 950903f183` (#1537) går `.main.patch` igenom, så ingen `.prN`-variant behövs | `__tests__/auto-send-signing-link-verified-sender.test.ts` (ny, ingår), `company-detail-disabled-email-readiness.test.ts`, `platform-company-legal-profile-review.test.ts`, `takeover-company-detail-stockholm.test.ts`; i `33-…stacked` även `company-settings-feedback.test.ts` | `git apply --check` OK på `1bb08a5beb`; 7 filer, 53/53 gröna, även efter #1537. `33-…stacked` efter serien: 8 filer, 64/64 gröna. Serien stannar vid 25 på grenens nya huvud (§11 fas 1 ändrade `document-actions.part-2.ts`); 26–30s och 33s går igenom utan 25 |
| 34 | `34-contract-facility-values-page` | Avtalsmallar §11 fas 2: registrerar personalens bekräftelsesida `/admin/customers/[id]/contracts/[contractId]/facility-values` (avtalets anläggningsuppgifter som skiljer sig från anläggningen bekräftas eller avvisas efter utskicket) med samma krav som signeringssidan (kundkortets layoutkrav och `contracts.write` eller `contracts.read`), och lägger routen i `scripts/ediel-rule-traced-routes.json`. Sidan, åtgärderna och migreringen 20261222810000 finns på grenen | #1565 (`lib/admin/adminPathAccess.ts`), #1563 (`scripts/ediel-rule-traced-routes.json`) | `__tests__/role-contract/pathRegistry.test.ts` (sidan saknas i registret utan patchen), `node scripts/ediel-rule-route-tracing.cjs` | `git apply --check` OK på grenen och efter 32; med patchen försvinner facility-values ur `pathRegistry`-avvikelsen (resten hör till 01, 29 och 32) |
| 35 | `35-company-staff-poa-upload` | Ägarbeslut 4 (2026-12-20, avtalsmallar-plan §11): bolagets handläggare med `masterdata.write` ser fliken Dokument (`authorization-documents`) på kundkortet och laddar upp kundens fullmakt där, inte bara plattformsadmin. Kundkortet skickar `canUploadAuthorizationDocuments` till `canShowCustomerWorkspaceTab`, visar uppladdningslänken och texten i Avtal & fullmakt (`canUploadPowerOfAttorney`), ger handläggaren formuläret för bara fullmakt (`companyStaff`) med avtalsval (`uploadContractOptions`), och visar `PowerOfAttorneyScopesSection` fortfarande bara för plattformsadmin. Serverkontrollerna, formuläret, avtalsbindningen och omstarten av väntande leverantörsbyte (ägarbeslut 3) finns på grenen | #1489, #1522 (`app/admin/customers/[id]/page.part-4.tsx`) | `__tests__/customer-card-poa-upload-company-staff.test.ts`, `uploaded-poa-unblock.test.ts`, `customer-workspace-navigation.test.ts` | `git apply --check` OK på grenen och efter 09 och 19; appens typkontroll ren med patchen |
| 36 | `36-contract-renewal-pricing` | Ägarbeslut 2026-12-20 (fast pris efter bindningstiden): fakturamotorns gamla väg delar en fakturaperiod vid bindningstidens slut när avtalet har exakt en förnyelseprisversion (`contract_renewal_price_v1`, skrivs bara av låsfunktionen i migration 20261222820000). Den tidigare prisversionen slutar dagen före i minnet (`renewalEffectivePriceVersions`), rader och id:n är oförändrade och prisbevisets `snapshotIds` är fortfarande alla inlästa rader. Bara energipris (och den kanoniska fakturaavgiften 0) delas; månadsavgift ger granskning. Registrerar sidan `/admin/contracts/forlangningar/priser` under `contracts.catalog` i sökvägsregistret (inte i menyn). Sidan, priskoden och migreringen finns på grenen; utan patchen hålls varje period från bindningstidens slut (`billing_price_snapshot_segment_incomplete`, eftersom den äldre versionens `valid_to` är öppen), så det gamla priset faktureras aldrig efter slutet. Med patchen får perioderna `price_timeline_invoice_review_required` (läs om prisunderlaget före attest), som vid andra prisbyten | #1002 (`lib/billing/underlayEngine.ts`), #1565 (`lib/admin/adminPathAccess.ts`); testfilen är olåst men testerna kräver motorn | `__tests__/billing-ready-underlay-stores-contract-snapshot-json.test.ts` (tre nya QB23-fall, två röda utan patchen), `__tests__/role-contract/pathRegistry.test.ts` (sidan saknas i registret utan patchen) | `git apply --check` OK ensam och efter 32 och 34; med patchen 67/67 gröna i motortestet och `tsc -p tsconfig.tests.json` ren; `pathRegistry` avviker då bara för 01, 29, 32 och 34 |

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
