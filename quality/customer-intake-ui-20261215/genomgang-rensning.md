# Städinventering – vad kan tas bort eller förenklas (endast läsning)

Datum: 2026-12-16. Repo: `/home/user/gridex-ops-platform`. Granskningen startade på `85bddf6a2`. HEAD flyttades under arbetet till `24773152f` av någon annan. Ingen fil i repot har ändrats, skapats eller köats för commit. Alla hjälpskript ligger i `(sessionens tillfälliga mapp)/`.

## Så här gjordes det

- **Importgraf** (`graph.cjs`): TypeScript-kompilatorns parser körs över alla `.ts/.tsx/.js/.mjs/.cjs` i repot utom `node_modules` och mappar som börjar med punkt (`.claude/worktrees`, `.patch-backups` och liknande). Totalt 5 890 filer. Grafen räknar med statiska importer, re-exporter, `import()`, `require()`, `vi.mock()`/`importActual` och `import('x')`-typer. Sökvägar löses med `@/*`.
- **Nåbarhet** (`reach.cjs`): utgår från Next-ingångar i `app/` (page/layout/route/error/loading/not-found/template/default …) samt `proxy.ts` och `next.config.ts`.
- **Oanvända exporter** (`exports.cjs`): en export räknas som oanvänd om ingen fil i repot importerar namnet. Tester och skript räknas med. Den som importerar `*` eller mockar räknas som att den använder allt, så resultatet blir försiktigt.
- **Bevisbindning**: alla sökvägar `app|components|lib/...` som förekommer i `quality/audits/ediel-masterplan-v2/**` (2 404 unika) och i `scripts/*.cjs` (672 unika) extraherades. Obs: 1 867 av 2 543 källfiler i app/components/lib står i ediel-manifesten, eftersom manifesten är historiska hashlistor över hela trädet (`f3-d-subtype-execution-source-20260918.json`, `gas-identity-runtime-20260920/gate-source-manifest-01.json`, `remaining-d-incoming-runtime-20260920/final-runtime-tree-binding-01.json`, `integration-20261001/ui-consumer-inventory.json`). Nästan alla kandidater blir därför **"bunden av bevis – rör ej"** enligt regeln. Bindningen gäller en historisk commit. Dessutom läser flera `scripts/*.cjs`/`.mjs` filerna som text (`mustContain`/`read(...)`), och de **går sönder** om filen tas bort. Varje kandidat nedan anger vilket som gäller.
- **Meny/behörighet** (`navsim.cjs`): `lib/admin/accessModel.ts` och `lib/admin/navigation.ts` transpileras och `getAdminNavigationGroups` körs per roll i `ROLE_PERMISSION_PROFILES` (bolagsvy, `isPlatformAdmin=false`).
- **Nästan lika filer** (`dup.cjs`): Jaccard-likhet på trimmade rader (utan import/kommentarer), tröskel ≥ 0,6.

### Elmarknadens zon – rör ej
Allt under `lib/ediel/**`, `app/admin/ediel/**`, `app/api/**/ediel/**`, `scripts/*ediel*`, `__tests__/ediel*`, `docs/ediel/**`, `quality/audits/ediel-masterplan-v2/**`, `lib/inbound-mail/**` och `supabase/**` listas bara här och föreslås aldrig för borttagning:
- 52 zonfiler nås inte från någon produktionsingång. De används bara av tester eller inte alls, till exempel `lib/ediel/core/edifactParser.ts`, `lib/ediel/prodat/buildProdat.ts` (21 testimportörer), `lib/ediel/utilts/*`, `lib/ediel/metering/*`, `lib/ediel/permissions/*`, `app/admin/ediel/correction-actions.ts`, `app/admin/ediel/document-reference-actions.ts` och `lib/inbound-mail/manualMailDocumentParserWorker.cjs` (laddas som worker via `next.config.ts`). **elmarknadens zon – rör ej.**
- 538 oanvända exporter i `lib/ediel/**` och `lib/inbound-mail/**`. **elmarknadens zon – rör ej.**
- 56 admin-sidor under `app/admin/ediel/**`. **elmarknadens zon – rör ej.**
- Part-filer i zonen: `app/admin/ediel/actions.part-1..5`, `app/admin/ediel/system-tests/actions.part-1..4`, `lib/ediel/testing/tgtEdifact.part-1..4`, `tgtRegistry.part-1..4`, `tgtTestData.part-1..3`, `lib/ediel/productionReadiness.part-1..3`, `lib/ediel/transport/index.part-1..2`, `lib/ediel/flows/utiltsDataRequest.part-1..2`, `lib/ediel/utiltsEngine.part-1` och `lib/inbound-mail/edielMailboxPoller.part-1..3`. **elmarknadens zon – rör ej.**
- 83 av 115 par med nästan lika filer ligger i zonen. **elmarknadens zon – rör ej.**

---

## 1. Källfiler i app/, components/ och lib/ som ingenting importerar

**Ingen fil i repot importerar dessa (4 filer utanför zonen):**

| Fil | Rader | Bevis | Bunden | Säkerhet | Risk | Förslag |
|---|---|---|---|---|---|---|
| `app/admin/companies/[id]/email-template-actions.ts` | 54 | 0 importörer i grafen. Namnet förekommer bara i loggar, manifest och `scripts/security-audit-rbac.mjs` (rad 276, filförteckning) | **bunden av bevis – rör ej** (ediel-manifest + RBAC-skriptet läser filen) | hög | medel: `npm run security:rbac` förväntar sig filen | behåll. Om ägaren godkänner: ta bort tillsammans med raden i `security-audit-rbac.mjs` |
| `app/admin/companies/[id]/tenant-platform-actions.ts` | 369 | 0 importörer. Läses som text av 7 skript (`gridex-contract-go-live-regression.cjs` rad 10, `gridex-invoice-fee-canonical-regression.cjs`, `company-legal-contract-runtime-regression.cjs`, `gridex-canonical-portfolio-pricing-regression.cjs`, `gridex-contract-legal-publication-completion-regression.cjs`, `gridex-contract-lifecycle-repair-regression.cjs`, `security-audit-rbac.mjs`) | **bunden av bevis – rör ej** | hög (död kod) | hög: 7 regressionsskript läser den | behåll |
| `app/admin/customers/[id]/switch-actions.ts` | 123 | 0 importörer. `security-audit-rbac.mjs` rad 155 kräver `mustContain(... 'assertCompanyAccessForGuard')`. Ersätts i praktiken av `switch-create-actions.ts` | **bunden av bevis – rör ej** | hög | medel | behåll. Om det godkänns: ta bort och flytta RBAC-kontrollen |
| `components/admin/customers/CustomerCardLegacyTabRedirect.tsx` | 34 | 0 importörer. Läses av `scripts/gridex-customer-card-real-tenant-simplification-regression.cjs` rad 37 och `gridex-contract-api-signature-visibility-regression.cjs` | **bunden av bevis – rör ej** | hög | medel | behåll |

**Används bara av tester eller skript, nås inte från någon produktionsingång (16 filer utanför zonen):**

| Fil | Rader | Importeras av | Bunden | Säkerhet att den är "död i prod" | Förslag |
|---|---|---|---|---|---|
| `app/admin/billing/invoice-files/actions.ts` | 8 | 2 tester. Sidan använder `submit.ts` direkt | nej | hög | kan tas bort ihop med de 2 testimporterna, eller behållas som tunn server-action. Låg vinst |
| `components/admin/customers/CustomerOperationsCard.tsx` | 617 | 1 test (`poa-status-form-guard.test.ts`) | ja (ediel-manifest) | hög | **bunden av bevis – rör ej**. Störst vinst om ägaren godkänner |
| `lib/analytics/biddingZoneResolver.ts` | 113 | 1 test | ja | hög | **bunden av bevis – rör ej** |
| `lib/billing/fullCreditProjection.ts` | 117 | 1 test | nej | hög | troligen påbörjad funktion (2026-12-02). Kontrollera med ägaren, annars behåll |
| `lib/customer-contracts/avtalslank/{client,evidence,preparation}.ts` | 303+65+108 | 2 tester | nej | hög | **behåll**: pågående funktion (2026-12-07, finns i `ediel-db01-reader-catalog.py` och migreringsmanifest) |
| `lib/customer-portal/partnerInvoices.ts` | 190 | 1 test + `scripts/gridex-api-billing-tenant-hardening-regression.cjs` | ja + cjs | hög | **bunden av bevis – rör ej** |
| `lib/email/sendApplicationEmail.ts` | 6 | 1 ediel-test (`ediel-tr-01-mail-channels.test.ts`) | ja | hög | **bunden av bevis – rör ej** (testet hör till zonen) |
| `lib/energy/svkPostalGridOwnerVerification.ts` | 504 | 1 test | ja | hög | **bunden av bevis – rör ej** |
| `lib/gdpr/restrictionEdielContacts.ts` | 100 | 1 SQL-test | nej | medel (ny 2026-12-04, Ediel-anknuten) | behåll tills vidare. Fråga ägaren om den ska kopplas in |
| `lib/integrations/publicApiErrorRegistry.ts` | 16 | 2 tester | ja | hög | **bunden av bevis – rör ej** |
| `lib/integrations/publicContractFeedSnapshot.ts` | 339 | 3 tester | ja | hög | **bunden av bevis – rör ej** |
| `lib/rbac/getUserPermissions.ts` | 186 | 1 test. Prod använder `getUserPermissionsInCompany.ts` | ja | hög | **bunden av bevis – rör ej** |
| `lib/tenant/companies.ts` | 213 | 1 test + `scripts/gridex-tenant-production-profile-chain-regression.cjs` | ja + cjs | hög | **bunden av bevis – rör ej** |
| `lib/website/contractLegalMailEvidence.ts` | 34 | 1 test | ja | hög | **bunden av bevis – rör ej** |

Kommando: `node graph.cjs && node unref.cjs && node reach.cjs`. Resultatet finns i `unref.txt`, `onlytest.txt` och `proddead.txt`.

## 2. Oanvända exporter i lib/ och components/

Utanför zonen finns **536 exporter i 178 filer** som ingen fil i repot importerar. **58** av dem används inte heller i sin egen fil (575 rader helt död kod). De övriga 478 används lokalt och behöver bara tappa `export`. Bland de 58 förekommer bara `reserveContractNumber` (i `scripts/gridex-canonical-onboarding-regression.cjs`) och `CustomerListRow` (i `__tests__/ui0105-company-view-customer-registry.test.ts`) som text i skript eller tester. Kontrollera dem innan de tas bort.

Säkerhet: hög för direkta importer. Risk: låg, eftersom typkontrollen fångar fel. Men nästan alla filer står i ediel-manifesten (kolumnen "Bunden"). Den regeln gäller alltså även här. Om ägaren godkänner gör man det lättast som ett separat PR "ta bort onödiga export-nyckelord", eftersom det inte ändrar beteende.

Helt död kod (utan lokal användning), urval: `lib/contracts/lifecycle.ts` (`CONTRACT_LIFECYCLE_TRANSITIONS`, `CONTRACT_LIFECYCLE_LABELS`, `CONTRACT_IMMUTABLE_VERSION_TRANSITIONS`, `CONTRACT_CHANNEL_TRANSITIONS`, `CONTRACT_PUBLICATION_VERSION_TRANSITIONS`, `isContractLifecycleTerminal`, `isContractSellable`), `lib/contracts/lifecycleErrors.ts:126 normalizeContractLifecycleResult`, `lib/contracts/channelPublication.ts:122 validateContractChannelReadiness`, `lib/validation/customerFields.ts:271 validateCustomerCoreFields` (51 rader), `lib/customer-portal/publicDto.ts:504 pagePublicItems`, `lib/customer-portal/admin.ts:88 listRecentCustomerPortalClaims`, `lib/legal/tenantLegalProfile.ts` (`canonicalAddressToDatabase`, `databaseContactToLegalContact`, `addressField`, `contactField`), `lib/pricing/unitOptions.ts` (`findPricingUnitOption`, `defaultPricingUnitForComponent`), `lib/performance/timing.ts:62 timeOperation`, `lib/routes/gridOwnerAgreements.ts:169 getGridOwnerAccessAgreementById`, `lib/tenant/activeCompanies.ts:40 getActiveCompany`, `lib/tenant/companies.ts:193 canInviteIntoCompany`, `lib/rbac/roleKeys.ts:35 isPlatformSuperAdminRole`, `lib/operations/fullmaktAutomation.ts:113 describeFullmaktAutomationTrigger`, `lib/staff-api/onboarding*.ts` (`STAFF_ONBOARDING_*_PATH`) och `lib/integrations/apiClientProfiles.ts:125 getApiClientProfile`. Hela listan finns i `unused-exports.json`.

Även i app/: den serverbaserade fasaden `app/admin/customers/[id]/actions.ts:97 uploadCustomerAuthorizationDocumentAction` och dess implementation i `actions.part-2.ts:37` (cirka 120 rader) används inte. UI:t (`components/admin/customers/document-card/UploadForm.tsx`) använder i stället `document-actions.ts`, och testet importerar `document-actions.part-2`. Grafen ser `*` på `actions.ts` bara via `vi.mock`. Säkerhet: hög. Bunden: ja (ediel-manifest). Förslag: ta bort dubbletten om ägaren godkänner. Annars behåll.

### Topp 100 efter storlek (utanför zonen)
| # | Fil:rad | Export | Typ | Rader | Används lokalt | Bunden av bevis | Förslag |
|---|---|---|---|---|---|---|---|
| 1 | `lib/contracts/lifecycleErrors.ts:157` | `CONTRACT_LIFECYCLE_REASON_MESSAGES` | const | 83 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 2 | `lib/energy/svkPostalGridOwnerVerification.ts:108` | `verifyUniqueSvkPostalGridOwner` | function | 196 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 3 | `lib/rbac/catalog.ts:22` | `ROLE_CATALOG` | const | 146 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 4 | `components/admin/analytics/CustomerPortfolioViews.tsx:82` | `PortfolioMonthTable` | function | 44 | ja | nej | ta bort `export` (behåll koden) |
| 5 | `lib/contracts/adminContractSchema.ts:220` | `ParsedAdminContractForm` | type | 65 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 6 | `lib/customers/documentAiExtraction.ts:23` | `extractContractOrAuthorizationFields` | function | 36 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 7 | `lib/validation/customerFields.ts:271` | `validateCustomerCoreFields` | function | 51 | nej | ja (ediel-manifest) + scripts/*.cjs | ta bort deklarationen |
| 8 | `lib/website/publicContracts.part-1.ts:465` | `publicComponentMetadata` | function | 53 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 9 | `components/admin/customers/SupplierSwitchBusinessView.tsx:11` | `supplierSwitchBusinessProgress` | const | 15 | ja | nej | ta bort `export` (behåll koden) |
| 10 | `lib/customer-operations/z01Prerequisites.ts:135` | `ensureFacilityLookupForZ01Blocker` | function | 49 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 11 | `components/admin/customers/switch-operations/helpers.ts:149` | `nextActionLabel` | function | 49 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 12 | `lib/customer-portal/consumptionAccess.ts:110` | `consumptionWindowsWithExclusions` | function | 28 | ja | nej | ta bort `export` (behåll koden) |
| 13 | `components/admin/analytics/CustomerPortfolioViews.tsx:57` | `ForecastCurve` | function | 24 | ja | nej | ta bort `export` (behåll koden) |
| 14 | `lib/integrations/tenantWebsiteProvisioning.ts:290` | `runTenantIntegrationSmokeTest` | function | 35 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 15 | `lib/legal/canonicalModules.ts:34` | `CANONICAL_LEGAL_MODULE_LABELS` | const | 30 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 16 | `lib/contracts/lifecycleErrors.ts:93` | `normalizeContractLifecycleBlocker` | function | 32 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 17 | `lib/customer-portal/apiData.ts:566` | `listPortalDocumentsPage` | function | 26 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 18 | `lib/website/publicContracts.part-1.ts:519` | `normalizeCalculationComponent` | function | 32 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 19 | `lib/email/eventVariableContracts.ts:234` | `EMAIL_TEMPLATE_SAMPLE_VARIABLES` | const | 31 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 20 | `lib/customer-operations/manualRequestSummary.ts:82` | `manualRequestStatusLabel` | function | 42 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 21 | `lib/billing/partnerAdapter.ts:25` | `BillingPartnerPayloadRow` | type | 40 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 22 | `lib/routes/routeDecisionTypes.ts:109` | `RouteDecisionDbRow` | type | 35 | nej | ja (ediel-manifest) | ta bort deklarationen |
| 23 | `lib/contracts/lifecycleErrors.ts:126` | `normalizeContractLifecycleResult` | function | 30 | nej | ja (ediel-manifest) + scripts/*.cjs | ta bort deklarationen |
| 24 | `lib/actor-registry/importActorRegistry.ts:76` | `holdAmbiguousSecondaryIdentifiers` | function | 18 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 25 | `lib/operations/adminPagination.ts:44` | `decodeAdminCursor` | function | 20 | ja | nej | ta bort `export` (behåll koden) |
| 26 | `components/admin/analytics/CustomerPortfolioViews.tsx:29` | `PortfolioKpis` | function | 12 | ja | nej | ta bort `export` (behåll koden) |
| 27 | `lib/website/publicContracts.part-1.ts:552` | `syntheticComponent` | function | 36 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 28 | `lib/routes/gridOwnerAgreements.ts:95` | `listGridOwnerAccessAgreements` | function | 25 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 29 | `lib/external-contracts/publicContractModel.ts:92` | `PublicContractLegal` | type | 29 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 30 | `lib/customer-operations/customerCardWorkflow.ts:206` | `CustomerCardWorkflowInput` | type | 20 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 31 | `lib/routes/gridOwnerAgreements.ts:39` | `GridOwnerAccessAgreementInput` | type | 28 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 32 | `lib/integrations/apiClientScopes.ts:18` | `STAFF_API_PERMISSION_GROUPS` | const | 8 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 33 | `lib/customer-operations/blockers.ts:1` | `CustomerOperationBlockerCode` | type | 28 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 34 | `lib/legal/publicLegalDocumentCache.ts:78` | `toPublicLegalDocumentView` | function | 30 | ja |  + scripts/*.cjs | ta bort `export` (behåll koden) |
| 35 | `lib/contracts/channelPublication.ts:122` | `validateContractChannelReadiness` | function | 30 | nej | ja (ediel-manifest) + scripts/*.cjs | ta bort deklarationen |
| 36 | `lib/contracts/lifecycleErrors.ts:278` | `contractLifecycleCodes` | function | 26 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 37 | `lib/customer-portal/publicDto.ts:504` | `pagePublicItems` | function | 31 | nej | ja (ediel-manifest) | ta bort deklarationen |
| 38 | `lib/pricing/canonicalInvoiceFee.ts:75` | `invoiceFeeComponents` | function | 22 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 39 | `lib/security/securityHeaders.ts:181` | `API_ROUTE_HEADER_OVERRIDES` | const | 10 | ja | nej | ta bort `export` (behåll koden) |
| 40 | `lib/website/applicationReview.ts:1` | `WebsiteApplicationStatus` | type | 32 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 41 | `lib/gdpr/erasureView.ts:19` | `ErasureCaseDetail` | type | 24 | ja | nej | ta bort `export` (behåll koden) |
| 42 | `lib/legal/tenantLegalProfile.ts:160` | `databaseAddressToCanonical` | function | 20 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 43 | `lib/customer-portal/admin.ts:88` | `listRecentCustomerPortalClaims` | function | 20 | nej | ja (ediel-manifest) | ta bort deklarationen |
| 44 | `lib/performance/timing.ts:42` | `logRouteTiming` | function | 18 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 45 | `lib/operations/switchStartDate.ts:44` | `SwitchStartDateResult` | type | 15 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 46 | `lib/gdpr/restrictionEdielQueue.ts:8` | `RestrictionEdielCase` | type | 18 | ja | nej | ta bort `export` (behåll koden) |
| 47 | `lib/integrations/billing/capway/types.ts:54` | `CapwayInvoiceDebt` | type | 25 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 48 | `lib/customer-portal/partnerInvoices.ts:19` | `PartnerInvoiceUpsertInput` | type | 25 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 49 | `lib/operations/switchStartDate.ts:27` | `SwitchStartDateInput` | type | 16 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 50 | `lib/performance/platformDashboardSummary.ts:33` | `PlatformDashboardSummary` | type | 25 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 51 | `lib/tenant/companyUserRoles.ts:14` | `COMPANY_MEMBERSHIP_ROLE_OPTIONS` | const | 9 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 52 | `lib/customers/statusLabels.ts:157` | `gridOwnerVerificationLabel` | function | 15 | nej | ja (ediel-manifest) + scripts/*.cjs | ta bort deklarationen |
| 53 | `lib/contracts/lifecycleErrors.ts:255` | `contractLifecycleBlockers` | function | 22 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 54 | `lib/customers/poaReadiness.ts:161` | `poaCustomerIdentity` | function | 14 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 55 | `lib/gdpr/restrictionView.ts:23` | `RestrictionDetail` | type | 20 | ja | nej | ta bort `export` (behåll koden) |
| 56 | `lib/customer-numbers/customerNumbers.ts:77` | `reserveContractNumber` | function | 20 | nej | ja (ediel-manifest) + scripts/*.cjs | ta bort deklarationen |
| 57 | `lib/security/securityHeaders.ts:162` | `apiSecurityHeaders` | function | 13 | ja | nej | ta bort `export` (behåll koden) |
| 58 | `lib/customer-portal/publicDto.ts:400` | `publicPortalApplication` | function | 21 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 59 | `lib/integrations/billing/capway/types.ts:80` | `CapwayInvoiceCustomer` | type | 22 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 60 | `lib/customer-legal/records.ts:14` | `CUSTOMER_LEGAL_BASIS` | const | 11 | ja | nej | ta bort `export` (behåll koden) |
| 61 | `lib/legal/tenantLegalProfile.ts:193` | `databaseContactToLegalContact` | function | 15 | nej | ja (ediel-manifest) + scripts/*.cjs | ta bort deklarationen |
| 62 | `lib/rbac/catalog.ts:613` | `getBehörighetMeta` | function | 19 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 63 | `lib/security/securityHeaders.ts:112` | `securityHeaders` | function | 13 | ja | nej | ta bort `export` (behåll koden) |
| 64 | `lib/website/publicContracts.part-1.ts:91` | `LEGAL_ACCEPTANCE_MODULE_PRIORITY` | const | 27 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 65 | `lib/operations/fullmaktAutomation.ts:113` | `describeFullmaktAutomationTrigger` | function | 14 | nej | ja (ediel-manifest) | ta bort deklarationen |
| 66 | `lib/tenant/companies.ts:193` | `canInviteIntoCompany` | function | 21 | nej | ja (ediel-manifest) + scripts/*.cjs | ta bort deklarationen |
| 67 | `lib/customers/poaReadiness.ts:247` | `stockholmDayStart` | function | 11 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 68 | `lib/pricing/contractSnapshot.ts:3` | `ContractSnapshotOfferInput` | type | 18 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 69 | `lib/email/manualEmailOutbox.ts:276` | `purgeAttachmentContent` | function | 17 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 70 | `lib/energy/lantmaterietExactAddress.ts:203` | `exactCandidate` | function | 13 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 71 | `components/admin/customers/CustomerCardLegacyTabRedirect.tsx:12` | `default` | function | 23 | nej | ja (ediel-manifest) + scripts/*.cjs | ta bort deklarationen |
| 72 | `lib/customer-legal/obligations.ts:17` | `WithdrawalCompensationInput` | type | 14 | ja | nej | ta bort `export` (behåll koden) |
| 73 | `components/admin/customers/SupplierSwitchBusinessView.tsx:27` | `getSupplierSwitchBusinessProgress` | function | 13 | ja | nej | ta bort `export` (behåll koden) |
| 74 | `lib/integrations/tenantWebsiteProvisioning.ts:34` | `TenantWebsiteProvisioningResult` | type | 20 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 75 | `lib/actor-registry/gridOwnerReconciliation.ts:59` | `GridOwnerFlagCode` | type | 17 | ja | nej | ta bort `export` (behåll koden) |
| 76 | `lib/performance/timing.ts:62` | `timeOperation` | function | 17 | nej | ja (ediel-manifest) | ta bort deklarationen |
| 77 | `lib/pricing/unitOptions.ts:53` | `defaultPricingUnitForComponent` | function | 9 | nej | ja (ediel-manifest) + scripts/*.cjs | ta bort deklarationen |
| 78 | `lib/customer-contracts/lifecycle.ts:22` | `ContractLifecycleSummary` | type | 17 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 79 | `lib/website/applicationReview.ts:319` | `readRequestedStartDate` | function | 20 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 80 | `lib/customers/intakePriceSnapshot.ts:16` | `IntakePriceSnapshotOffer` | type | 7 | ja | nej | ta bort `export` (behåll koden) |
| 81 | `lib/cis/billingReadiness.ts:15` | `BillingReadinessIssue` | type | 20 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 82 | `lib/platform/dataCleanup.ts:3` | `CleanupCustomerCandidate` | type | 21 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 83 | `lib/tenant/integrity.ts:35` | `TenantIntegrityFinding` | type | 20 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 84 | `lib/customer-portal/customerEvents.ts:35` | `CustomerEventSchema` | const | 12 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 85 | `lib/customers/intakePriceSnapshot.ts:7` | `IntakePriceSnapshotParams` | type | 9 | ja | nej | ta bort `export` (behåll koden) |
| 86 | `lib/operations/actionableStatus.ts:5` | `OPERATION_ACTION_STATUSES` | const | 8 | ja | nej | ta bort `export` (behåll koden) |
| 87 | `lib/contracts/lifecycleErrors.ts:335` | `ContractLifecycleActionError` | class | 13 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 88 | `lib/pricing/spot/intervalCoverage.ts:17` | `DayCoverageResult` | type | 17 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 89 | `lib/staff-api/queryPolicy.ts:26` | `assertStrictStaffQuery` | function | 9 | ja | nej | ta bort `export` (behåll koden) |
| 90 | `lib/gdpr/customerDataPurgeCron.ts:71` | `CompanyPurgeOutcome` | type | 15 | ja | nej | ta bort `export` (behåll koden) |
| 91 | `lib/customer-operations/facilityLookupAutomation.ts:4` | `FacilityLookupAutomationResult` | type | 19 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 92 | `lib/billing/importParser.ts:8` | `BillingImportRow` | type | 17 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 93 | `lib/email/manualEmailOutbox.ts:296` | `manualOutboxRfcMessageId` | function | 6 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 94 | `lib/billing/pricingEngine.ts:5` | `PricingComponentRuleRow` | type | 20 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 95 | `components/admin/analytics/CustomerPortfolioViews.tsx:42` | `ForecastHorizonCards` | function | 14 | ja | nej | ta bort `export` (behåll koden) |
| 96 | `lib/customers/customerCardSnapshot.ts:118` | `isSignedPowerOfAttorney` | function | 16 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 97 | `lib/contracts/lifecycleErrors.ts:1` | `ContractLifecycleBlocker` | type | 16 | ja | ja (ediel-manifest) + scripts/*.cjs | ta bort `export` (behåll koden) |
| 98 | `lib/pricing/types.ts:67` | `PriceComponentType` | type | 22 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 99 | `components/admin/customers/document-card/helpers.ts:119` | `sortOutboundByLatestActivity` | function | 13 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |
| 100 | `lib/energy/svkPostalGridOwnerVerification.ts:56` | `SvkPostalGridOwnerVerificationResult` | type | 15 | ja | ja (ediel-manifest) | ta bort `export` (behåll koden) |

## 3. Admin-sidor utanför menyn

Det finns 188 `app/admin/**/page.tsx`. Av dem ligger 56 i `app/admin/ediel/**` (**elmarknadens zon – rör ej**) och 24 andra har dynamiska segment (`[id]`). De är länkmål per definition och har inte granskats enskilt. Kvar blir **108 statiska sidor**: **63** finns i `lib/admin/navigation.ts` (`businessNavigation.ts` grupperar bara om samma poster och lägger inte till några href). **45** finns inte i menyn och klassas så här (sökning efter href-strängen i app/components/lib, med `revalidatePath` och sidans egen mapp borträknade):

**Flik eller undersida (länkas från en föräldrasida) – behåll:**
`/admin/analytics/deviations`, `/admin/analytics/forecast`, `/admin/analytics/reports` (flikar i `app/admin/analytics/_components.tsx`), `/admin/pricing/spot-prices`, `/admin/pricing/campaigns`, `/admin/pricing/components`, `/admin/pricing/period-locks` (lista i `app/admin/pricing/page.tsx` rad 51–57), `/admin/billing/full-credit-reviews` (`billing/page.tsx:316`), `/admin/gdpr/restrictions/ediel-queue` (`gdpr/page.tsx:207`), `/admin/outbound/missing-billing-underlays`, `/admin/outbound/missing-meter-values`, `/admin/outbound/ready-switches` (`outbound/page.tsx`).

**Länkmål från andra sidor eller komponenter – behåll:**
`/admin/controltower` (`app/admin/page.tsx:540`), `/admin/operations` (`app/dashboard/page.tsx:163`), `/admin/operations/tasks`, `/admin/operations/ready-to-execute`, `/admin/operations/integrity` (`data-quality/page.tsx:229`), `/admin/operations/perioder` (`operations/automation/page.tsx:153`), `/admin/customers/imports` (`CustomerBulkImportPanel.tsx:104`), `/admin/customers/segments` (`operations/integrity/page.tsx:475`), `/admin/electricity-suppliers` (`CustomerSiteForm.tsx:201`), `/admin/platform/actor-testing`, `/admin/platform/work-queue`, `/admin/platform/contract-trace` (`contracts/page.tsx:1157`), `/admin/platform/ediel/routes` (`companies/page.tsx:283`), `/admin/platform/legal-templates` (`legal-readiness/page.tsx:43`), `/admin/pricing/price-plans` (`TenantPlatformControls.tsx:693`).

**Ingen inkommande länk ("död" eller "bara via URL"):**

| Sida | Rader | Skydd | Bevis | Bunden | Säkerhet | Risk | Förslag |
|---|---|---|---|---|---|---|---|
| `/admin/platform/metering-period-attribution` | 99 | plattformsadmin | 0 länkar. Ny funktion enligt ägarbeslut 2026-12-10 ("Steg 9") | **nej** | hög | låg | **behåll och lägg till i plattformsmenyn** (till exempel gruppen Operations). Annars hittar ingen sidan |
| `/admin/customers/duplicates` | 101 | `customers.list` | 0 länkar. Ny (2026-12) med `lib/customers/duplicates.ts` | ja | hög | låg | behåll och **länka från kundlistan eller datakvalitet** |
| `/admin/billing/quality` | 192 | `billing.workspace` | 0 länkar | ja | hög | låg | behåll och länka från `/admin/billing`, eller ta bort efter ägarbeslut |
| `/admin/operations/automation` | 167 | `operations.automation` | 0 inkommande länkar. Den länkar själv ut till perioder och export-center | ja | hög | låg | länka från arbetskön eller kontrolltornet, eller ta bort |
| `/admin/operations/sync` | 174 | `operations.sync` | länkas bara från `CustomerSyncBoard` som bara används på samma sida | ja | hög | låg | samma som ovan |
| `/admin/billing/underlays` (listsidan) | 90 | `billing.workspace` | bara detaljsidor `/underlays/[id]` länkas (`controltower/page.tsx:182`) | ja | hög | låg | behåll. Eventuellt länk från `/admin/billing` |
| `/admin/price-area-localities` | 63 | plattformsadmin | bara självlänk (`PriceAreaLocalitiesTable.tsx:52`) | ja | hög | låg | lägg i plattformsmenyn (Routes) eller ta bort |
| `/admin/billing/import` och `/admin/billing/ai-parser` | 83 / 114 | `billing.import` | bara i `lib/admin/hrefAccess.ts:20-21` (behörighetskarta), ingen länk | ja (+1 skript för import) | hög | låg | länka från `/admin/billing` eller ta bort båda tillsammans med kartposterna |
| `/admin/company-actor-status` | 46 | egen `anyOf: communication.read, users.read` | bara i `hrefAccess.ts:41` och returmålslistan i `platform/actor-testing/actions.ts:355` | ja | medel | medel (returmål) | behåll. Notera att sidkravet avviker från `ADMIN_PAGE_ACCESS['company.actor_status']` |
| `/admin/customers/tenant-test` | 203 | plattformsadmin | 0 länkar. Visar "Batch3/Batch4C"-rolltester (gammal verifieringssida) | ja | hög | låg | **kandidat för borttagning** efter ägarbeslut |
| `/admin/platform/customers/archived` | 259 | plattformsadmin | 0 länkar. Läses av `security-audit-rbac.mjs` och `gridex-customer-card-tenant-ux-regression.cjs` | **bunden av bevis – rör ej** | hög | medel | behåll. Bör länkas från `/admin/customers` för plattformsadmin |
| `/admin/platform/ediel/versions` | 50 | plattformsadmin | 0 länkar. `security-audit-rbac.mjs` kräver den | **bunden av bevis – rör ej** (Ediel-närliggande) | hög | medel | behåll |
| `/admin/customer-applications` och `/admin/external-contract-intakes` | 17 + 17 | – | **byte-identiska** omdirigeringsalias till `/admin/website-applications`. 0 länkar. `external-contract-intakes` finns i `gridex-launch-regression.cjs` | ja | hög | låg (gamla bokmärken) | ersätt med en `redirects()`-post i `next.config.ts` och ta bort båda sidorna (kräver ägarbeslut, eftersom de är bundna) |
| `/admin/pricing/portfolio-prices` | 14 | – | omdirigering till `/admin/pricing/portfolio-settlements`. 0 länkar (bara `revalidatePath` i `portfolio-settlements/actions.ts:48`) | ja | hög | låg | samma: `next.config.ts`-redirect och ta bort `revalidatePath`-raden |

## 4. Menyposter som ingen roll ser

Simulering för alla 16 roller i `ROLE_PERMISSION_PROFILES` (bolagsvy, `isPlatformAdmin=false`), med `node navsim.cjs`:

| Menypost (COMPANY_NAVIGATION) | Krav | Roller som ser den | Kommentar |
|---|---|---|---|
| `transport_exception_alarms` → `/admin/ediel/transport-exception-alarms` | `communication.write` | **ingen** | `communication.write` finns i katalogen och DB (migrering `20260930...`), men ingen roll i `ROLE_PERMISSION_PROFILES` har den. Syns bara med en individuell DB-tilldelning eller för plattformsadmin. **elmarknadens zon – rör ej** (målsidan). Menyposten i `navigation.ts` kan granskas av ägaren |
| `certificate_trust` → `/admin/ediel/certificate-trust` | `communication.write` | **ingen** | samma som ovan |
| `certificate_crl_sources` | `platformOnly` i bolagsmenyn | **ingen tenantroll** | syns bara för plattformsadmin som växlat till bolagsvy. Avsiktligt? Placeringen i COMPANY_NAVIGATION är förvirrande |
| `whitelabel.*` (4 poster) | roll `white_label_platform_admin` + `whitelabel.read` | bara white_label_platform_admin | korrekt |

Alla poster i PLATFORM_NAVIGATION syns bara för plattformsadmin, eftersom läget alltid är `company_view` för andra. Kraven `requiredPermissions` på plattformsposter (till exempel `ediel.retention.submit`, `communication.read`) **påverkar därför aldrig** synligheten, för `canAccessAdminNavigationItem` returnerar `true` för plattformsadmin innan behörigheterna prövas. De fälten är död konfiguration (gäller till exempel `navigation.ts` rad 205–207 och 218–228). Undantaget är `portfolio` med `requiredRoles: ['super_admin']`. Det kravet prövas och fungerar. Förslag: förenkla genom att ta bort `requiredPermissions` från poster som är `platformOnly`. Säkerhet: hög. Risk: låg. Bunden: `navigation.ts` står i ediel-manifestet och i `security-audit-rbac.mjs`, så **bunden av bevis – rör ej** utan ägarbeslut.

## 5. Sidor som bara omdirigerar

| Sida | Mål | Länkas från | Bunden | Förslag |
|---|---|---|---|---|
| `app/admin/billing/export-center/page.tsx` (7 rader) | `/admin/billing` | `operations/automation/page.tsx:154` (Link "Exportcenter") + 5× `revalidatePath` | ja | peka länken direkt mot `/admin/billing`, ta bort `revalidatePath('/admin/billing/export-center')` (5 ställen) och ersätt sidan med redirect i `next.config.ts`. Undersidan `export-center/[id]` finns kvar och är riktig |
| `app/admin/billing/partner-invoices/page.tsx` (5 rader) | `/admin/billing` | `components/admin/customers/CustomerPortalAccessCard.tsx:63` | ja | peka länken direkt och flytta redirecten till `next.config.ts` |
| `app/admin/customer-applications/page.tsx` | `/admin/website-applications` | – | ja | se avsnitt 3 |
| `app/admin/external-contract-intakes/page.tsx` | `/admin/website-applications` | – | ja + cjs | se avsnitt 3 (identisk med föregående) |
| `app/admin/pricing/portfolio-prices/page.tsx` | `/admin/pricing/portfolio-settlements` | – | ja | se avsnitt 3 |
| `app/developers/partner-api/page.tsx` (5 rader) | `/developers/customer-portal-api#partner-api` | 3 skript (`check-api-documentation-*.cjs`, `gridex-multitenant-website-application-flow-regression.cjs`) + 1 test | **bunden av bevis – rör ej** | behåll (publik dokumentations-URL) |

Komponenten `CustomerCardLegacyTabRedirect.tsx` är en omdirigering som ingen använder (se avsnitt 1). `next.config.ts` har redan 3 `redirects()` som mönster att följa.

## 6. Behörigheter

**a) Behörigheter i accessModel som ingen roll har:** inga. Alla värden i `ADMIN_PAGE_ACCESS` finns i minst en profil.

**b) Behörigheter i profilerna som ingen TS-kod kräver:** `metering_points.read`, `tenants.read` och `whitelabel.write` förekommer inte i app/lib/components utanför accessModel/catalog. De används däremot i DB-funktioner (8, 10 respektive 7 migreringar). **Behåll**, de är inte döda.

**c) Sidnycklar (`AdminPageKey`) som aldrig används** (0 träffar i app/lib/components/__tests__/scripts): `company.actor_status`, `platform.white_labels`, `platform.ediel.rules`, `platform.ediel.versions`, `platform.ediel.routes`, `masterdata.network_owners`, `masterdata.electricity_suppliers`, `masterdata.price_area_localities`, `integrations.routes`, `users.detail`. Motsvarande sidor använder `requirePlatformAdminAccess()` eller ett eget inline-krav. Säkerhet: hög. Risk: låg (typunion + objekt, typkontrollen fångar fel). Förslag: ta bort de 10 nycklarna, eller låt sidorna använda dem. `accessModel.ts` är **bunden av bevis** (ediel-manifest), så ägarbeslut krävs.

**d) Behörigheter som koden kräver men ingen profil i `ROLE_PERMISSION_PROFILES` ger** (personalbehörigheter, där API-scopes som `customer_*`, `partner_*`, `staff_*` och `website_*` är bortfiltrerade):
- `communication.write` (95 filer), `ediel_testing.write` (22), `billing_underlay.write` (14, till exempel `metering/page.tsx:44`, `outbound/page.tsx:166`), `billing_adjustment.full_credit_decide` (4, `billing/full-credit-reviews`), `contracts.create` (`signature/policy.ts:5`, `operations/db.part-1.ts:811`), `operations.write` (`supplierSwitchWorkerAuthority.ts:41`), `masterdata.audit.read` (`masterdataPermissions.ts:4`), `ediel.retention.*` (17+ filer), `ediel.*.review` och `ediel.send/read/profile.write/production.pause` (zonen).
- De finns i katalogen (`lib/rbac/catalog.ts`) och/eller i DB, men ingen standardroll får dem. Funktionerna kräver alltså manuell tilldelning per användare eller roll i DB. Detta är **inte städning** utan en produktfråga: ska till exempel `company_admin` få `communication.write` och `billing_underlay.write`? Notera också att `contracts.publish`, `contracts.archive`, `contracts.edit_draft`, `contracts.pause` och `contracts.delete_unused` bara förekommer i katalogen och i ingen kod. Det är kandidater för borttagning ur katalogen om DB inte heller använder dem (inte kontrollerat mot migreringar). Säkerhet: medel.
- `whitelabel.read` och `whitelabel.write` finns i profilerna men saknas i `PERMISSION_CATALOG` (då visas en genererad etikett). Förslag: lägg till dem i katalogen (liten fix).

## 7. Oanvända npm-beroenden

Inga. Alla 14 `dependencies` och 16 `devDependencies` används: `@tailwindcss/postcss` via `postcss.config.mjs`, `tailwindcss` via `@import "tailwindcss"` i `app/globals.css`, `@vitest/coverage-v8` via `vitest.config.ts` (coverage), `babel-plugin-react-compiler` via `reactCompiler: true`, `ldapts` bara i `lib/ediel/security/*` (zonen) och `mailauth` bara i `lib/inbound-mail/manualSenderVerification.ts` (zonen). Kommandot var en grep på `from/require/import()` per paket över app/lib/components/scripts/__tests__/e2e/config. knip kördes inte, eftersom egen graf räckte och inga filer skulle skrivas i repot.

## 8. Dubbletter och nästan identiska sidor eller komponenter

| Grupp | Likhet | Bevis | Bunden | Förslag |
|---|---|---|---|---|
| `app/admin/whitelabel/companies/page.tsx`, `whitelabel/actor-testing/page.tsx`, `whitelabel/go-live/page.tsx` | 0,75 (rad för rad identiska utom funktionsnamn, titel och underrubrik). Alla tre hämtar `listActorTestingSummaries` och visar samma `ActorTestingCompanyTable` med samma `basePath` | `diff` visar bara 2 rader skillnad | ja (ediel-manifest) | **slå ihop** till en sida (till exempel `/admin/whitelabel/companies`) med flikar eller filter. De två andra blir redirect eller tas bort ur menyn (3 menyposter blir 1). Säkerhet: hög. Risk: låg. Ägarbeslut krävs |
| `whitelabel/actor-testing/[companyId]/evidence/{pdf,csv,raw}/route.ts` och `platform/actor-testing/[companyId]/evidence/*` | 0,65–0,80 | skiljer sig bara i guard (`requireAdminAccess` + `userCanManageActorTestingForCompany` jämfört med `requirePlatformAdminAccess`) | ja | **behåll**. Skillnaden är tenantkontrollen. Kan förenklas till en delad handler med guard som parameter, men det är säkerhetskritiskt och ger liten vinst |
| `whitelabel/portfolio/export/route.ts` och `analytics/portfolio/export/route.ts` | låg | olika scope-logik | ja | behåll |
| `app/admin/{billing,customers,operations,system-health}/loading.tsx` | 1,00 (identiska) + `companies/[id]/loading.tsx` 0,88 och `customers/[id]/loading.tsx` 0,76 | identiskt innehåll | ja | gör en gemensam skelettkomponent i `components/admin/`. Mycket låg vinst |
| `app/{dashboard,portal,teckna-avtal}/loading.tsx` | 1,00 | identiska | ja | samma som ovan |
| `app/admin/error.tsx` och `app/error.tsx` | 0,61 | – | ja | behåll (olika layout) |
| `app/api/v1/customer/{invoices,powers-of-attorney,contracts}/route.ts` | 0,69–0,75 | samma skelett | – | behåll (API-kontrakt) |
| `lib/operations/businessActions/{endAgreement,requestMeteringAccess,terminateMeteringAccess}.ts` | 0,66 | samma mönster | ja | eventuellt en fabriksfunktion. Låg prioritet |
| Hjälpfunktioner: `formValue` definieras i **12** action-filer, `normalizeCustomerType` i 8 (finns redan i `lib/customers/normalizeCustomerType.ts`), `normalizeDateOrNull` och `isDatabaseShapeError` dubbelt i part-filerna | – | `grep -rlE "function formValue"` | flera bundna | samla i `lib/forms/` och importera. Medel vinst. Gör det i små PR:er |
| `uploadCustomerAuthorizationDocumentAction` finns i **två** implementationer (`customers/[id]/actions.part-2.ts:37` utan state, `document-actions.part-2.ts:22` med state). Bara den senare används | – | se avsnitt 2 | ja | ta bort den oanvända |

## 9. Filer uppdelade i "part-1..N" (utanför zonen)

Mönstret: en tunn fasadfil (`X.ts`/`X.tsx`, 3–174 rader) re-exporterar eller omsluter `X.part-N` (cirka 240–1 470 rader var). Uppdelningen gjordes för att hålla filer under 2 000 rader enligt AGENTS.md. Indelningen följer storlek och inte ansvar, och delade hjälpfunktioner är dubblerade mellan delarna.

| Grupp | Fasad | Delar (rader) | Innehåll |
|---|---|---|---|
| `app/admin/customers/[id]/actions` | `actions.ts` (174, egen logik för mätvärdesberedning + re-export) | p1 1073: formulärhjälpare, normalisering, switch-avstämning (33 exp.). p2 947: dokumentuppladdning (oanvänd dubblett), switch-readiness, skapa switch (10). p3 1097: nätägarbegäran, fullmaktspaket, registrera nuvarande leverantörs svar (5). p4 909: partnerexport, mutationskontext, livscykelbeslut (11) | kundkortets serveråtgärder |
| `app/admin/customers/[id]/document-actions` | 22 | p1 950: kontext, filnamn och lagringsväg, datumnormalisering (24). p2 1012: ladda upp, verifiera, arkivera, aktivera fullmaktsdokument (4) | dokument och fullmakt |
| `app/admin/customers/[id]/page` | `page.tsx` (3) | p1 842: typer och formatering (36). p2 831: sektioner (blockerare, livscykel, fullmakt, anteckningar, audit, webbspårning). p3 237: kommunikationssektion. p4 1474: själva sidan `CustomerAdminDetailPage` | kundkortssidan |
| `app/admin/customers/[id]/profile-actions` | 25 | p1 576: `runCustomerCardAction`, strängar och normalisering (18). p2 312: testdatamärkning, arkivering, radering av lagring (8) | profilåtgärder |
| `app/admin/customers/actions` | 39 | p1 1124: typer och konstanter för kundintag (54). p2 1163: dokumentuppladdning och dubblettmatchning (20). p3 1005: `createCustomerAction`, importrader och AI-extraktion (13). p4 677: massimport och förhandsgranskning (11) | kundintag och import |
| `app/admin/customers/page` | 3 | p1 814: typer, filter, PAGE_SIZE (33). p2 417: `AdminCustomersPage` | kundlistan |
| `lib/customer-operations/automation` | 5 | p1 1102: jobbtyper och hjälpare (36). p2 974: databegäran, mätpunkt, Z02 (14). p3 769: `processSupplierSwitch`, `processJob`, `processCustomerOperationJobs` | jobbkörare |
| `lib/operations/db` | 4 | p1 1148: actor, audit, idempotens, anteckningar (35). p2 1072: listor över switch-kandidater, händelser och uppgifter (21) | driftens DB-lager |
| `lib/website/publicContracts` | 8 | p1 965: juridiska versioner och acceptansordning, komponentmetadata (40, flera oanvända exporter, se avsnitt 2). p2 864: `publicContractResponse`, juridiskt paket (16). p3 1014: prisval och portföljprissättning (17) | publikt avtals-API |

Förslag: ingen omedelbar åtgärd. Delarna är bundna (ediel-manifest, och flera läses av skript som `security-audit-rbac.mjs` via fasaderna). På sikt kan man dela efter ansvar (till exempel `customers/[id]/actions/switch.ts`, `.../poa.ts`) och samtidigt ta bort dubblerade hjälpfunktioner.

---

## Sammanfattning – prioriterad åtgärdslista (allt kräver ägarbeslut eftersom filerna är bevisbundna, utom där "nej" anges)

1. **Lägg till i menyn (inte bunden):** `/admin/platform/metering-period-attribution`. Länka även `/admin/customers/duplicates`, `/admin/billing/quality`, `/admin/operations/automation` och `/admin/operations/sync` (bundna, men bara tillägg av länkar i andra filer).
2. **Rätta inaktuella länkar:** `operations/automation/page.tsx:154` → `/admin/billing`, `CustomerPortalAccessCard.tsx:63` → `/admin/billing`. Ta bort 5× `revalidatePath('/admin/billing/export-center')` och 1× `revalidatePath('/admin/pricing/portfolio-prices')`.
3. **Ersätt 5 redirect-sidor med `next.config.ts`-redirects:** `customer-applications`, `external-contract-intakes`, `pricing/portfolio-prices`, `billing/export-center` (bara page.tsx, behåll `[id]`) och `billing/partner-invoices`.
4. **Slå ihop 3 white-label-sidor** till 1.
5. **Ta bort död kod efter ägarbeslut och efter att de skript som läser filerna har justerats:** `switch-actions.ts`, `email-template-actions.ts`, `CustomerCardLegacyTabRedirect.tsx`, den oanvända `uploadCustomerAuthorizationDocumentAction` i `actions.ts`/`actions.part-2.ts`, `/admin/customers/tenant-test`, de 10 oanvända `AdminPageKey`, 58 helt döda exporter och `export`-nyckelordet på 478 andra.
6. **Behåll** `tenant-platform-actions.ts` (7 skript läser den), `avtalslank/*` (pågående), `fullCreditProjection.ts` och `restrictionEdielContacts.ts` (nya) samt allt i zonen.
7. **Produktfråga (inte städning):** ingen standardroll får `communication.write`, `billing_underlay.write`, `ediel_testing.write`, `billing_adjustment.full_credit_decide`, `contracts.create` eller `operations.write`. Därför syns två menyposter för ingen tenantroll. Lägg också till `whitelabel.read/write` i `PERMISSION_CATALOG`.

Inga npm-beroenden kan tas bort.

### Verifieringsmatris (bara läsning)
| Kommando/skript | Resultat |
|---|---|
| `node graph.cjs` | 5 890 filer, 2 641 importerade mål, 2 olösta (syntetiska testvägar) |
| `node unref.cjs` / `node reach.cjs` | 5 helt oimporterade, 75 nås inte från produktion (52 i zonen) |
| `node exports.cjs` | 1 074 oanvända exporter (536 utanför zonen, 58 helt döda) |
| `node navsim.cjs` | 3 bolagsmenyposter syns för ingen tenantroll |
| `node dup.cjs` | 115 par ≥ 0,6 (83 i zonen) |
| grep mot `quality/audits/ediel-masterplan-v2/**` och `scripts/*.cjs` | 2 404 respektive 672 bundna sökvägar |

Begränsningar: dynamiskt sammansatta href-strängar (till exempel `` `${base}/x` ``) kan missas. Sidor med dynamiska segment granskades inte enskilt. Behörigheter i DB (`role_permissions`) jämfördes inte rad för rad, bara förekomst i migreringar. Inga tester eller bygg kördes, eftersom granskningen bara läste.
