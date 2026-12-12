# Two-tenant cross-isolation matrix (GRIDEX-OPS-ASSURANCE-001, step 1)

Base: `origin/main` `ff601797f`. Machine-readable source: [`two-tenant-fixtures.json`](two-tenant-fixtures.json).
Validated by `__tests__/two-tenant-matrix-manifest.test.ts` (no live DB): every route exists under `app/`, every
table/view exists in `supabase/schema.sql` (schema-qualified when not `public`), every evidence entry is
`path:line#snippet` and the snippet must still appear within +/-3 lines of the cited line, every cited test file
exists, and the coverage column here matches the manifest.

Single-tenant browser E2E exists (`e2e/browser/*.spec.mjs`). No browser or HTTP-level spec logs in as tenant B
and requests tenant A ids. Existing cross-tenant proof is unit/PGlite-level (cited below).

## Fixtures (synthetic only, no PII, no secrets)

- `tenant_a` = `00000000-0000-4000-8000-00000000000a`, `tenant_b` = `00000000-0000-4000-8000-00000000000b`.
- Actors: `tenant_a_admin`, `tenant_a_user`, `tenant_b_admin`, `tenant_b_customer` (portal identity via B's
  integration client), `tenant_b_api_client` (partner/staff/website key owned by B), `platform_admin`, `anon`.
- Every row assumes the target record is owned by tenant A; the actor is the one listed.

## Coverage levels

- **COVERED**: an existing test calls real code (route, or the lib function the route delegates to) and asserts this
  actor/operation/outcome against a foreign-tenant fixture. Source-string tests are never counted.
- **PARTIAL**: an existing test exercises the same guard or a sibling operation, but not this exact combination
  (including mocked loaders without an other-company fixture, and helper-level-only proofs).
- **GAP**: no existing test asserts this combination.

Totals: 109 rows; 48 COVERED, 25 PARTIAL, 36 GAP.

## Highest-risk GAPs (recommended next PRs)

1. **ADM-16 / ADM-17 / ADM-18** – white-label actor-testing evidence CSV/PDF/raw on `[companyId]` (IDOR surface).
   The guard does check company access: `userCanManageActorTestingForCompany` (`lib/ediel/actorTesting.ts:884-897`)
   allows platform admins, otherwise requires the company's `white_label_platform_id` to be one where the user is an
   active owner/admin. No test asserts a B admin is refused for an A `companyId`.
2. **ADM-09** – white-label portfolio export takes `platform`/`company` from the query string; the route verifies
   company-in-platform, platform membership is delegated to the RPC. Only a source-string test exists.
3. **ADM-13** – contract-originals: guarded in the lib `session()` (`contractOriginalSourceIntake.ts:23-29`,
   current-tenant `p_company_id`), but no cross-company test.
4. **INV-03 / INV-09 / INV-11** – portal invoice attachment download, admin group-invoice-file download, internal
   invoice credit: tenant-scoped in code, no foreign-tenant assertion.
5. **DOC-01 / CON-04** – admin document signed URLs for a document row of another company (only the
   storage-path variant is tested).

Also: **ADM-06** (no two-tenant browser E2E), **COM-02 / AUD-03** (RLS as authenticated B member vs A rows),
**EDI-02 / EDI-05 / EDI-11, EDI-14..EDI-19** (Ediel lists, delivery reports, retention/source originals),
**CUS-12 / CUS-15 / CUS-16** (portal metering values, move-out, profile-update).

## Observations (not defects)

- `app/api/admin/mail-review/[id]/attachments/[part]/route.ts:14` reads `manual_inbound_messages` without a
  company filter. Safe today only because line 11 restricts the route to platform admins (COM-03, covered).
- `app/admin/messages/page.tsx:142-146` has no `else` for tenant users without a company; this is fail-closed
  because `tenantReadCompanyId` throws first (`lib/tenant/adminScope.ts:56`, ADM-04 covered).
- Platform actor-testing evidence routes (ADM-14/15) trust `[companyId]` after `requirePlatformAdminAccess()`,
  which is acceptable for platform scope.

## Not yet in matrix (step-2 scope)

Generated from `find app/api -name route.ts` (OpenAPI document routes excluded) minus every path cited above:
154 API route files are not yet rows. Groups:

- **admin** (4): `admin/customer-documents/relations`, `admin/customer-switch-form-options`, `admin/ediel/production-contracts`, `admin/ediel/recovery`
- **cron** (19): `cron/analytics/daily`, `cron/analytics/monthly`, `cron/billing/invoice-dispatch-period`, `cron/billing/invoice-export-retry`, `cron/billing/invoice-file-reconciliation`, `cron/billing/monthly`, `cron/data-quality/scan`, `cron/ediel/actor-readiness` …
- **ediel *-sources / *-retention / scope reads** (52): `ediel/ai-purpose-sources`, `ediel/ai-purpose-sources/[artifactId]`, `ediel/ai-purpose-sources/[artifactId]/review`, `ediel/bilateral-prodat-sources`, `ediel/bilateral-prodat-sources/[artifactId]`, `ediel/bilateral-prodat-sources/[artifactId]/review`, `ediel/bilateral-prodat-sources/scope`, `ediel/customer-record-retention` …
- **ediel other (beneficiary, brp, incidents, outbox, services, requested-changes)** (8): `ediel/beneficiary/exports/process`, `ediel/beneficiary/series/[seriesId]`, `ediel/brp/changes`, `ediel/business-incidents`, `ediel/outbox/process`, `ediel/outbox/process-company`, `ediel/requested-changes`, `ediel/services/commands`
- **internal** (26): `internal/billing/full-credit-reviews/[id]`, `internal/billing/generate-underlay`, `internal/billing/period-locks`, `internal/billing/qualify-mixed-e66`, `internal/billing/requalify-single-e66`, `internal/contracts/[contractId]/price-addenda`, `internal/contracts/[contractId]/price-addenda/[documentId]/activate`, `internal/contracts/[contractId]/price-addenda/[documentId]/review` …
- **platform** (4): `platform/energy/import/grid-areas`, `platform/energy/import/spot-prices`, `platform/energy/import/svk-geometries`, `platform/energy/resolve`
- **public** (1): `public/energy-area`
- **v1/customer** (8): `v1/customer/events`, `v1/customer/legal-acceptances`, `v1/customer/notifications/read`, `v1/customer/powers-of-attorney`, `v1/customer/powers-of-attorney/evidence`, `v1/customer/support/cases`, `v1/customer/support/cases/[reference]/attachments`, `v1/customer/sync`
- **v1/integration** (1): `v1/integration/context`
- **v1/public-contracts** (2): `v1/public-contracts`, `v1/public-contracts/diagnostics`
- **v1/staff** (12): `v1/staff/cases/[reference]`, `v1/staff/cases/[reference]/attachments`, `v1/staff/cases/[reference]/events`, `v1/staff/cases/[reference]/notes`, `v1/staff/cases/[reference]/phone-interactions`, `v1/staff/cases/[reference]/status`, `v1/staff/customers/[ref]/identity-change`, `v1/staff/roles` …
- **v1/staff-onboarding** (2): `v1/staff-onboarding/identity/resolve`, `v1/staff-onboarding/invitations/accept`
- **v1/website** (12): `v1/website/customer-applications`, `v1/website/customer-applications/[applicationId]`, `v1/website/customer-events`, `v1/website/energy-area/resolve`, `v1/website/legal-bundle`, `v1/website/market-price/current`, `v1/website/portfolio-prices`, `v1/website/public-contracts` …
- **webhooks** (3): `webhooks/billing/[provider]`, `webhooks/manual-inbound`, `webhooks/resend`

Also step-2 scope: route handlers outside `app/api` (19 under `app/admin`/portal, e.g. `app/admin/agreements/grid-owners/documents/route.ts`); those not cited above need rows.
## Matrix


### customers

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| CUS-01 | tenant_b_admin | read_by_id | ui_route | `app/admin/customers/[id]/layout.tsx` / `customers` | not_found_page | `app/admin/customers/[id]/layout.tsx:25`<br>`app/admin/customers/[id]/layout.tsx:37`<br>`app/admin/customers/[id]/layout.tsx:40` | COVERED | `__tests__/customer-card-lookup-not-found.test.ts` | critical |
| CUS-02 | platform_admin | read_by_id | ui_route | `app/admin/customers/[id]/layout.tsx` / `customers` | allow | `app/admin/customers/[id]/layout.tsx:37` | COVERED | `__tests__/customer-card-lookup-not-found.test.ts` | medium |
| CUS-03 | tenant_b_admin | read_list | ui_route | `app/admin/customers/page.part-2.tsx` / `customers` | own_only | `app/admin/customers/page.part-2.tsx:26` | GAP | — | high |
| CUS-04 | tenant_b_api_client | read_by_id | api_route | `app/api/v1/staff/customers/[ref]/route.ts` / `customers` | deny_404 | `lib/staff-api/customerHandlers.ts:72`<br>`lib/staff-api/customerHandlers.ts:75` | PARTIAL | `__tests__/staff-api-customer-routes.test.ts` | high |
| CUS-05 | tenant_b_api_client | read_list | api_route | `app/api/v1/staff/customers/route.ts` / `customers` | own_only | `lib/staff-api/customerHandlers.ts:35`<br>`lib/staff-api/customerHandlers.ts:54` | COVERED | `__tests__/staff-api-customer-routes.test.ts` | high |
| CUS-06 | tenant_b_api_client | write | api_route | `app/api/v1/staff/customers/[ref]/contact/route.ts` / `customers` | deny_404 | `lib/staff-api/customerHandlers.ts:82`<br>`lib/staff-api/customerHandlers.ts:89` | PARTIAL | `__tests__/staff-api-customer-routes.test.ts` | high |
| CUS-07 | tenant_b_admin | delete | rls | `customers` (RLS) | deny_403 | `supabase/schema.sql:241742` | GAP | — | medium |
| CUS-08 | tenant_b_customer | read_by_id | api_route | `app/api/v1/customer/powers-of-attorney/evidence/[verificationReference]/route.ts` / `powers_of_attorney` | deny_404 | `app/api/v1/customer/powers-of-attorney/evidence/[verificationReference]/route.ts:5`<br>`lib/customer-portal/poaArchiveRoutes.ts:73`<br>`lib/customer-portal/poaArchiveRoutes.ts:84` | COVERED | `__tests__/customer-poa-archive-api.test.ts` | critical |
| CUS-09 | tenant_b_customer | read_list | api_route | `app/api/v1/customer/portal-bundle/route.ts` / `customer_sites` | own_only | `app/api/v1/customer/portal-bundle/route.ts:360`<br>`app/api/v1/customer/portal-bundle/route.ts:236` | PARTIAL | `__tests__/customer-api-site-metering-links.test.ts`<br>`__tests__/customer-portal-bundle-retention-once.test.ts` Foreign canonical site exclusion asserted; a full B identity vs A bundle is not. | high |
| CUS-10 | tenant_b_customer | read_by_id | api_route | `app/api/v1/customer/me/route.ts` / `customer_portal_identities` | own_only | `app/api/v1/customer/me/route.ts:28`<br>`app/api/v1/customer/me/route.ts:45` | GAP | — | medium |
| CUS-11 | tenant_b_customer | read_list | api_route | `app/api/v1/customer/sites/route.ts` / `customer_sites` | own_only | `app/api/v1/customer/sites/route.ts:19`<br>`app/api/v1/customer/sites/route.ts:24` | PARTIAL | `__tests__/customer-api-site-metering-links.test.ts` | high |
| CUS-12 | tenant_b_customer | read_list | api_route | `app/api/v1/customer/metering-values/route.ts` / `metering_values` | own_only | `app/api/v1/customer/metering-values/route.ts:85`<br>`app/api/v1/customer/metering-values/route.ts:115` | COVERED | `__tests__/two-tenant-customer-metering-values.test.ts` | high |
| CUS-13 | tenant_b_customer | read_list | api_route | `app/api/v1/customer/consumption/metering-values/route.ts` / `metering_values` | own_only | `app/api/v1/customer/consumption/metering-values/route.ts:4`<br>`lib/customer-portal/consumptionRoutes.ts:49`<br>`lib/customer-portal/consumptionRoutes.ts:54` | COVERED | `__tests__/customer-consumption-routes.test.ts` | high |
| CUS-14 | tenant_b_customer | read_list | api_route | `app/api/v1/customer/consumption/sites/route.ts` / `customer_sites` | own_only | `app/api/v1/customer/consumption/sites/route.ts:4`<br>`lib/customer-portal/consumptionRoutes.ts:58` | COVERED | `__tests__/customer-consumption-routes.test.ts` | medium |
| CUS-15 | tenant_b_customer | write | api_route | `app/api/v1/customer/move-out/route.ts` / `customer_sites` | deny_404 | `app/api/v1/customer/move-out/route.ts:47`<br>`app/api/v1/customer/move-out/route.ts:120` | COVERED | `__tests__/two-tenant-customer-move-out.test.ts` | high |
| CUS-16 | tenant_b_customer | write | api_route | `app/api/v1/customer/profile-update/route.ts` / `customers` | deny_404 | `app/api/v1/customer/profile-update/route.ts:243`<br>`app/api/v1/customer/profile-update/route.ts:65` | COVERED | `__tests__/two-tenant-customer-profile-update.test.ts` | high |
| CUS-17 | tenant_b_api_client | write | api_route | `app/api/v1/customer-portal/sync/route.ts` / `customers` | own_only | `app/api/v1/customer-portal/sync/route.ts:268`<br>`app/api/v1/customer-portal/sync/route.ts:127` | COVERED | `__tests__/portal-sync-unique-customer.test.ts` Actor is B website/portal integration client; matching factors in A are not considered. | high |

### contracts

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| CON-01 | tenant_b_admin | read_list | ui_route | `app/admin/contracts/page.tsx` / `customer_contracts` | own_only | `app/admin/contracts/page.tsx:870`<br>`app/admin/contracts/page.tsx:928`<br>`app/admin/contracts/page.tsx:241` | PARTIAL | `__tests__/admin-remaining-pages-canonical-scope.test.ts` Canonical-scope sweep mocks loaders (returns []); no other-company row fixture is asserted absent. | high |
| CON-02 | tenant_b_customer | read_list | api_route | `app/api/v1/customer/contracts/route.ts` / `customer_contracts` | own_only | `app/api/v1/customer/contracts/route.ts:20`<br>`app/api/v1/customer/contracts/route.ts:25` | GAP | — | high |
| CON-03 | tenant_b_api_client | read_list | rpc | `app/api/v1/contracts/route.ts` / `customer_contracts` | own_only | `app/api/v1/contracts/route.ts:92`<br>`app/api/v1/contracts/route.ts:140`<br>`app/api/v1/contracts/route.ts:141` | PARTIAL | `__tests__/public-contract-feed-round-trips.test.ts` | medium |
| CON-04 | tenant_b_admin | export_download | api_route | `app/api/admin/customer-contract-documents/[documentId]/route.ts` / `customer_contract_documents` | deny_403 | `app/api/admin/customer-contract-documents/[documentId]/route.ts:20`<br>`app/api/admin/customer-contract-documents/[documentId]/route.ts:42` | GAP | — | critical |
| CON-05 | tenant_a_admin | export_download | storage | `app/api/admin/customer-contract-documents/[documentId]/route.ts` / `customer_contract_documents` | deny_404 | `app/api/admin/customer-contract-documents/[documentId]/route.ts:42` | COVERED | `__tests__/customer-contract-document-storage-scope.test.ts` A-owned document row pointing at a B-prefixed storage object is refused. | critical |

### invoices

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| INV-01 | tenant_b_customer | read_by_id | api_route | `app/api/v1/customer/invoices/[id]/route.ts` / `customer_invoices` | deny_404 | `app/api/v1/customer/invoices/[id]/route.ts:72`<br>`app/api/v1/customer/invoices/[id]/route.ts:83`<br>`app/api/v1/customer/invoices/[id]/route.ts:96` | PARTIAL | `__tests__/customer-portal-invoice-detail-api.test.ts` Existing test only proves foreign credit notes are not counted; the invoice-itself 404 for a B identity is not asserted. | critical |
| INV-02 | tenant_b_customer | read_list | api_route | `app/api/v1/customer/invoices/route.ts` / `customer_invoices` | own_only | `app/api/v1/customer/invoices/route.ts:19`<br>`app/api/v1/customer/invoices/route.ts:24` | GAP | — | high |
| INV-03 | tenant_b_customer | export_download | storage | `app/api/v1/customer/invoices/[id]/route.ts` / `customer_invoice_documents` | deny_404 | `app/api/v1/customer/invoices/[id]/route.ts:118`<br>`app/api/v1/customer/invoices/[id]/route.ts:135` | GAP | — | critical |
| INV-04 | tenant_b_admin | read_by_id | ui_route | `app/admin/billing/invoices/[id]/page.tsx` / `customer_invoices` | not_found_page | `app/admin/billing/invoices/[id]/page.tsx:78`<br>`app/admin/billing/invoices/[id]/page.tsx:80`<br>`app/admin/billing/invoices/[id]/page.tsx:102` | GAP | — | high |
| INV-05 | tenant_b_admin | export_download | ui_route | `app/admin/billing/export-center/[id]/download/route.ts` / `customer_invoices` | deny_404 | `app/admin/billing/export-center/[id]/download/route.ts:21`<br>`app/admin/billing/export-center/[id]/download/route.ts:29`<br>`app/admin/billing/export-center/[id]/download/route.ts:38` | COVERED | `__tests__/billing-export-download-authority.test.ts` | critical |
| INV-06 | platform_admin | export_download | ui_route | `app/admin/billing/export-center/[id]/download/route.ts` / `customer_invoices` | deny_403 | `app/admin/billing/export-center/[id]/download/route.ts:29` | COVERED | `__tests__/billing-export-download-authority.test.ts` Platform admin without a selected company is refused. | medium |
| INV-07 | tenant_b_admin | delete | rls | `customer_invoices` (RLS) | deny_403 | `supabase/schema.sql:241592` | GAP | — | medium |
| INV-08 | tenant_b_admin | export_download | ui_route | `app/admin/billing/invoice-files/[id]/route.ts` / `invoice_export_files` | deny_404 | `app/admin/billing/invoice-files/[id]/route.ts:19`<br>`app/admin/billing/invoice-files/[id]/route.ts:24`<br>`app/admin/billing/invoice-files/[id]/route.ts:28` | PARTIAL | `__tests__/admin-remaining-pages-canonical-scope.test.ts` Selected-company mode is asserted; an A file id requested from B is not. | critical |
| INV-09 | tenant_b_admin | export_download | ui_route | `app/admin/billing/group-invoice-files/[id]/route.ts` / `gridex_billing_source.price_series_invoice_neutral_files` | deny_403 | `app/admin/billing/group-invoice-files/[id]/route.ts:27`<br>`app/admin/billing/group-invoice-files/[id]/route.ts:28`<br>`lib/billing/consolidatedInvoiceFileAdmin.ts:46` | GAP | — Company check is inside the RPC (p_company_id from selected scope). | critical |
| INV-10 | tenant_b_admin | write | api_route | `app/api/internal/invoices/[id]/corrections/route.ts` / `customer_invoices` | deny_403 | `app/api/internal/invoices/[id]/corrections/route.ts:38` | PARTIAL | `__tests__/invoice-correction-api-boundary.test.ts` Selected-company receipt binding asserted; B actor on A invoice not. | high |
| INV-11 | tenant_b_admin | write | api_route | `app/api/internal/invoices/[id]/credit/route.ts` / `customer_invoices` | deny_403 | `app/api/internal/invoices/[id]/credit/route.ts:124`<br>`app/api/internal/invoices/[id]/credit/route.ts:208` | COVERED | `__tests__/two-tenant-internal-invoice-credit.test.ts` | critical |
| INV-12 | tenant_b_admin | write | api_route | `app/api/internal/invoices/[id]/dispute/route.ts` / `invoice_export_items` | deny_403 | `app/api/internal/invoices/[id]/dispute/route.ts:20`<br>`app/api/internal/invoices/[id]/dispute/route.ts:22` | COVERED | `__tests__/internal-billing-target-company-authorization.test.ts` Coverage is explicit target-company authorization (different company refused), not a B user requesting an A id. | high |
| INV-13 | tenant_b_admin | read_by_id | api_route | `app/api/internal/invoices/[id]/provider-status/route.ts` / `invoice_export_items` | deny_404 | `app/api/internal/invoices/[id]/provider-status/route.ts:24`<br>`app/api/internal/invoices/[id]/provider-status/route.ts:26`<br>`app/api/internal/invoices/[id]/provider-status/route.ts:27` | COVERED | `__tests__/internal-billing-target-company-authorization.test.ts` Coverage is explicit target-company authorization (different company refused), not a B user requesting an A id. | high |
| INV-14 | tenant_b_admin | write | api_route | `app/api/internal/invoices/[id]/purchase/route.ts` / `invoice_export_items` | deny_403 | `app/api/internal/invoices/[id]/purchase/route.ts:50`<br>`app/api/internal/invoices/[id]/purchase/route.ts:52` | COVERED | `__tests__/internal-billing-target-company-authorization.test.ts`<br>`__tests__/manual-invoice-purchase-idempotency.test.ts` Coverage is explicit target-company authorization (different company refused), not a B user requesting an A id. | high |
| INV-15 | tenant_b_admin | read_by_id | api_route | `app/api/internal/invoices/[id]/corrections/preparation/route.ts` / `customer_invoices` | deny_404 | `app/api/internal/invoices/[id]/corrections/preparation/route.ts:15`<br>`app/api/internal/invoices/[id]/corrections/preparation/route.ts:25` | GAP | — | high |
| INV-16 | tenant_b_admin | read_by_id | api_route | `app/api/internal/invoice-exports/[id]/route.ts` / `invoice_export_runs` | deny_404 | `app/api/internal/invoice-exports/[id]/route.ts:17`<br>`app/api/internal/invoice-exports/[id]/route.ts:19`<br>`app/api/internal/invoice-exports/[id]/route.ts:20` | COVERED | `__tests__/internal-billing-target-company-authorization.test.ts` Coverage is explicit target-company authorization (different company refused), not a B user requesting an A id. | high |
| INV-17 | tenant_b_admin | write | api_route | `app/api/internal/invoice-exports/[id]/retry/route.ts` / `invoice_export_runs` | deny_403 | `app/api/internal/invoice-exports/[id]/retry/route.ts:27`<br>`app/api/internal/invoice-exports/[id]/retry/route.ts:29` | COVERED | `__tests__/internal-billing-target-company-authorization.test.ts` Coverage is explicit target-company authorization (different company refused), not a B user requesting an A id. | high |
| INV-18 | tenant_b_admin | write | api_route | `app/api/internal/invoice-exports/[id]/send/route.ts` / `invoice_export_runs` | deny_403 | `app/api/internal/invoice-exports/[id]/send/route.ts:27`<br>`app/api/internal/invoice-exports/[id]/send/route.ts:29` | COVERED | `__tests__/internal-billing-target-company-authorization.test.ts` Coverage is explicit target-company authorization (different company refused), not a B user requesting an A id. | critical |

### customer_cases

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| CAS-01 | tenant_b_customer | read_by_id | api_route | `app/api/v1/customer/support/cases/[reference]/route.ts` / `customer_cases` | deny_404 | `lib/customer-service/supportApiHandlers.ts:112`<br>`lib/customer-service/supportApiHandlers.ts:117` | COVERED | `__tests__/tenantservice-support-conversation.test.ts` Asserted at lib/customer-cases/support level, not through the HTTP route. | critical |
| CAS-02 | tenant_b_customer | write | api_route | `app/api/v1/customer/support/cases/[reference]/messages/route.ts` / `customer_case_events` | deny_404 | `lib/customer-service/supportApiHandlers.ts:132` | COVERED | `__tests__/tenantservice-support-conversation.test.ts` | critical |
| CAS-03 | tenant_b_customer | export_download | storage | `app/api/v1/customer/support/cases/[reference]/attachments/[attachmentReference]/route.ts` / `customer_case_attachments` | deny_404 | `lib/customer-service/supportApiHandlers.ts:297` | COVERED | `__tests__/tenantservice-support-attachments.test.ts` Asserted against downloadSupportAttachment, not the route. | critical |
| CAS-04 | tenant_b_api_client | write | api_route | `app/api/v1/staff/cases/[reference]/messages/route.ts` / `customer_cases` | deny_404 | `lib/staff-api/caseHandlers.ts:130` | COVERED | `__tests__/staff-api-cases.test.ts` | critical |
| CAS-05 | tenant_b_api_client | read_list | api_route | `app/api/v1/staff/cases/route.ts` / `customer_cases` | own_only | `lib/staff-api/caseHandlers.ts:76`<br>`lib/staff-api/caseHandlers.ts:88` | COVERED | `__tests__/staff-api-cases.test.ts` | high |
| CAS-06 | tenant_b_api_client | export_download | storage | `app/api/v1/staff/cases/[reference]/attachments/[attachmentReference]/file/route.ts` / `customer_case_attachments` | deny_404 | `lib/staff-api/caseHandlers.ts:236`<br>`lib/staff-api/caseHandlers.ts:239` | PARTIAL | `__tests__/tenantservice-support-attachments.test.ts` Shared downloadSupportAttachment is tested; the staff route with a B client is not. | critical |
| CAS-07 | tenant_b_admin | read_by_id | ui_route | `app/admin/customer-cases/[caseId]/page.tsx` / `customer_cases` | not_found_page | `app/admin/customer-cases/[caseId]/page.tsx:32`<br>`app/admin/customer-cases/[caseId]/page.tsx:38`<br>`app/admin/customer-cases/[caseId]/page.tsx:39` | PARTIAL | `__tests__/support-case-page-access.test.ts` Test refuses a foreign case within the selected company; a case owned by another company is not a fixture. | high |
| CAS-08 | tenant_b_admin | export_download | ui_route | `app/admin/customer-cases/[caseId]/attachments/[reference]/route.ts` / `customer_case_attachments` | deny_404 | `app/admin/customer-cases/[caseId]/attachments/[reference]/route.ts:11`<br>`app/admin/customer-cases/[caseId]/attachments/[reference]/route.ts:13`<br>`app/admin/customer-cases/[caseId]/attachments/[reference]/route.ts:15` | PARTIAL | `__tests__/support-case-page-access.test.ts` | critical |
| CAS-09 | tenant_b_api_client | write | api_route | `app/api/v1/staff/cases/[reference]/assignee/route.ts` / `customer_cases` | deny_403 | `lib/staff-api/caseHandlers.ts:175`<br>`lib/staff-api/caseHandlers.ts:182` | COVERED | `__tests__/staff-case-assignee-eligibility.test.ts` Assigning a staff member from another company is rejected. | medium |

### documents

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| DOC-01 | tenant_b_admin | export_download | api_route | `app/api/admin/customer-documents/[documentId]/route.ts` / `customer_authorization_documents` | deny_403 | `app/api/admin/customer-documents/[documentId]/route.ts:47`<br>`app/api/admin/customer-documents/[documentId]/route.ts:56`<br>`app/api/admin/customer-documents/[documentId]/route.ts:68` | GAP | — Row-level company mismatch (assertCompanyAccessForGuard -> 403) is not asserted. | critical |
| DOC-02 | tenant_a_admin | export_download | storage | `app/api/admin/customer-documents/[documentId]/route.ts` / `customer_authorization_documents` | redirect_away | `app/api/admin/customer-documents/[documentId]/route.ts:23`<br>`app/api/admin/customer-documents/[documentId]/route.ts:27` | COVERED | `__tests__/admin-customer-document-storage-scope.test.ts` A-owned row pointing at a B storage path is not signed. | critical |
| DOC-03 | tenant_b_customer | read_by_id | api_route | `app/api/v1/customer/documents/route.ts` / `customer_documents` | deny_404 | `app/api/v1/customer/documents/route.ts:26`<br>`app/api/v1/customer/documents/route.ts:31`<br>`app/api/v1/customer/documents/route.ts:49` | GAP | — | high |
| DOC-04 | tenant_b_admin | export_download | api_route | `app/api/admin/powers-of-attorney/[powerOfAttorneyId]/document/route.ts` / `powers_of_attorney` | deny_404 | `app/api/admin/powers-of-attorney/[powerOfAttorneyId]/document/route.ts:16`<br>`app/api/admin/powers-of-attorney/[powerOfAttorneyId]/document/route.ts:18`<br>`app/api/admin/powers-of-attorney/[powerOfAttorneyId]/document/route.ts:22` | PARTIAL | `__tests__/poa-storage-and-access.test.ts` Test proves archive refuses a foreign POA; the route 404/403 is not asserted. | high |

### communications

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| COM-01 | tenant_b_admin | read_list | ui_route | `app/admin/customers/[id]/contracts/[contractId]/signature/page.tsx` / `communication_logs` | not_found_page | `app/admin/customers/[id]/contracts/[contractId]/signature/page.tsx:149`<br>`app/admin/customers/[id]/contracts/[contractId]/signature/page.tsx:150`<br>`app/admin/customers/[id]/contracts/[contractId]/signature/page.tsx:75` | GAP | — | high |
| COM-02 | tenant_b_admin | read_list | rls | `communication_logs` (RLS) | empty | `supabase/schema.sql:229227`<br>`supabase/schema.sql:77690` | COVERED | `__tests__/two-tenant-rls-communication-audit.test.ts` | high |
| COM-03 | tenant_a_admin | export_download | api_route | `app/api/admin/mail-review/[id]/attachments/[part]/route.ts` / `manual_inbound_messages` | deny_403 | `app/api/admin/mail-review/[id]/attachments/[part]/route.ts:11` | COVERED | `__tests__/manual-mail-review-attachment-access.test.ts` Unscoped manual_inbound_messages read (line 14) is safe only because line 11 restricts it to platform admins. | critical |
| COM-04 | platform_admin | export_download | api_route | `app/api/admin/mail-review/[id]/attachments/[part]/route.ts` / `manual_inbound_messages` | allow | `app/api/admin/mail-review/[id]/attachments/[part]/route.ts:14` | COVERED | `__tests__/manual-mail-review-attachment-access.test.ts` | low |
| COM-05 | tenant_b_customer | read_list | api_route | `app/api/v1/customer/notifications/route.ts` / `customer_notifications` | own_only | `app/api/v1/customer/notifications/route.ts:19`<br>`app/api/v1/customer/notifications/route.ts:22` | GAP | — | medium |

### audit_events

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| AUD-01 | tenant_b_admin | read_list | ui_route | `app/admin/audit/page.tsx` / `audit_logs` | own_only | `app/admin/audit/page.tsx:50`<br>`app/admin/audit/page.tsx:63`<br>`app/admin/audit/page.tsx:74` | PARTIAL | `__tests__/admin-remaining-pages-canonical-scope.test.ts` Page is in the canonical-scope sweep as 'global'; a B-only fixture asserting no A rows is absent. | high |
| AUD-02 | platform_admin | read_list | ui_route | `app/admin/audit/page.tsx` / `audit_logs` | allow | `app/admin/audit/page.tsx:56`<br>`app/admin/audit/page.tsx:64` | PARTIAL | `__tests__/admin-remaining-pages-canonical-scope.test.ts` | low |
| AUD-03 | tenant_b_admin | read_list | rls | `audit_logs` (RLS) | empty | `supabase/schema.sql:228693`<br>`supabase/schema.sql:228711` | COVERED | `__tests__/two-tenant-rls-communication-audit.test.ts` | high |
| AUD-04 | tenant_b_admin | delete | rls | `audit_logs` (RLS) | deny_403 | `supabase/schema.sql:241082` | GAP | — | medium |

### ediel_messages

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| EDI-01 | tenant_b_admin | read_by_id | ui_route | `app/admin/messages/[id]/page.tsx` / `ediel_messages` | not_found_page | `app/admin/messages/[id]/page.tsx:53`<br>`app/admin/messages/[id]/page.tsx:57`<br>`app/admin/messages/[id]/page.tsx:58` | COVERED | `__tests__/admin-message-detail-business-view.test.ts` | high |
| EDI-02 | tenant_b_admin | read_list | ui_route | `app/admin/messages/page.tsx` / `ediel_messages` | own_only | `app/admin/messages/page.tsx:121`<br>`app/admin/messages/page.tsx:142`<br>`app/admin/messages/page.tsx:143` | GAP | — | high |
| EDI-03 | tenant_b_admin | export_download | storage | `app/api/ediel/messages/[messageId]/transport-copy/route.ts` / `ediel_messages` | deny_403 | `app/api/ediel/messages/[messageId]/transport-copy/route.ts:12`<br>`app/api/ediel/messages/[messageId]/transport-copy/route.ts:20`<br>`app/api/ediel/messages/[messageId]/transport-copy/route.ts:44` | PARTIAL | `__tests__/ediel-transport-copy-api.test.ts` Selected-tenant reauthorization is asserted; a B session requesting an A messageId is not. | critical |
| EDI-04 | platform_admin | export_download | api_route | `app/api/ediel/messages/[messageId]/transport-copy/route.ts` / `ediel_messages` | deny_403 | `app/api/ediel/messages/[messageId]/transport-copy/route.ts:14` | COVERED | `__tests__/ediel-transport-copy-api.test.ts` | medium |
| EDI-05 | tenant_b_admin | read_by_id | api_route | `app/api/ediel/messages/[messageId]/delivery-reports/route.ts` / `ediel_messages` | deny_403 | `app/api/ediel/messages/[messageId]/delivery-reports/route.ts:9`<br>`app/api/ediel/messages/[messageId]/delivery-reports/route.ts:11`<br>`app/api/ediel/messages/[messageId]/delivery-reports/route.ts:14` | GAP | — | high |
| EDI-06 | tenant_b_admin | write | ui_route | `app/admin/ediel/outbox/actions.ts` / `ediel_messages` | deny_403 | `app/admin/ediel/outbox/actions.ts:33`<br>`app/admin/ediel/outbox/actions.ts:39` | COVERED | `__tests__/ediel-admin-outbox-action-company-scope.test.ts` | high |
| EDI-07 | tenant_b_admin | export_download | api_route | `app/api/ediel/beneficiary/exports/[jobId]/route.ts` / `metering_values` | deny_403 | `app/api/ediel/beneficiary/exports/[jobId]/route.ts:10`<br>`app/api/ediel/beneficiary/exports/[jobId]/route.ts:12`<br>`app/api/ediel/beneficiary/exports/[jobId]/route.ts:16` | PARTIAL | `__tests__/ediel-sc-010-beneficiary-export.test.ts` Selected tenant/actor is forwarded; an A job id from B is not asserted. | high |
| EDI-08 | tenant_b_admin | write | api_route | `app/api/ediel/beneficiary/series/[seriesId]/exports/route.ts` / `metering_values` | deny_403 | `app/api/ediel/beneficiary/series/[seriesId]/exports/route.ts:12`<br>`app/api/ediel/beneficiary/series/[seriesId]/exports/route.ts:14`<br>`app/api/ediel/beneficiary/series/[seriesId]/exports/route.ts:24` | PARTIAL | `__tests__/ediel-sc-010-beneficiary-export.test.ts` | high |
| EDI-09 | tenant_b_admin | export_download | api_route | `app/api/ediel/decision-evidence-retention/[policyId]/document/route.ts` / `gridex_ediel_retention.decision_evidence_policies` | deny_403 | `app/api/ediel/decision-evidence-retention/[policyId]/document/route.ts:3` | COVERED | `__tests__/ediel-decision-evidence-retention-http.test.ts` | high |
| EDI-10 | tenant_b_admin | export_download | api_route | `app/api/ediel/decision-evidence-retention/original/[retentionClass]/[targetId]/document/route.ts` / `gridex_ediel_retention.decision_evidence_policies` | deny_403 | `app/api/ediel/decision-evidence-retention/original/[retentionClass]/[targetId]/document/route.ts:3` | PARTIAL | `__tests__/ediel-decision-evidence-retention-http.test.ts` | high |
| EDI-11 | tenant_b_admin | export_download | api_route | `app/api/ediel/message-content-retention/[decisionId]/document/route.ts` / `gridex_ediel_retention.blob_decisions` | deny_403 | `app/api/ediel/message-content-retention/[decisionId]/document/route.ts:6` | COVERED | `__tests__/two-tenant-ediel-retention-document.test.ts` | high |
| EDI-12 | tenant_b_admin | export_download | api_route | `app/api/ediel/signed-brp-declarations/[artifactId]/original/route.ts` / `gridex_brp_declaration_intake.artifacts` | deny_403 | `app/api/ediel/signed-brp-declarations/[artifactId]/original/route.ts:7`<br>`app/api/ediel/signed-brp-declarations/[artifactId]/original/route.ts:9` | PARTIAL | `__tests__/ediel-signed-brp-intake.test.ts` Foreign native read scope test calls readSignedBrpDeclaration without the original flag; HTTP original test is own-company only. | high |
| EDI-13 | tenant_b_admin | export_download | api_route | `app/api/ediel/requested-customer-change-sources/[artifactId]/source/route.ts` / `gridex_requested_customer_changes.artifacts` | deny_403 | `app/api/ediel/requested-customer-change-sources/[artifactId]/source/route.ts:6` | PARTIAL | `__tests__/ediel-requested-customer-change-http.test.ts` | high |
| EDI-14 | tenant_b_admin | export_download | api_route | `app/api/ediel/ai-purpose-sources/[artifactId]/source/route.ts` / `gridex_ai_purpose_sources.artifacts` | deny_403 | `app/api/ediel/ai-purpose-sources/[artifactId]/source/route.ts:6`<br>`app/api/ediel/ai-purpose-sources/[artifactId]/source/route.ts:7` | COVERED | `__tests__/two-tenant-ediel-source-downloads.test.ts` | high |
| EDI-15 | tenant_b_admin | export_download | api_route | `app/api/ediel/bilateral-prodat-sources/[artifactId]/source/route.ts` / `gridex_bilateral_prodat.artifacts` | deny_403 | `app/api/ediel/bilateral-prodat-sources/[artifactId]/source/route.ts:6`<br>`app/api/ediel/bilateral-prodat-sources/[artifactId]/source/route.ts:7` | GAP | — | high |
| EDI-16 | tenant_b_admin | export_download | api_route | `app/api/ediel/network-registry-sources/[artifactId]/source/route.ts` / `gridex_network_registry_sources.artifacts` | deny_403 | `app/api/ediel/network-registry-sources/[artifactId]/source/route.ts:6`<br>`app/api/ediel/network-registry-sources/[artifactId]/source/route.ts:7` | COVERED | `__tests__/two-tenant-ediel-source-downloads.test.ts` | medium |
| EDI-17 | tenant_b_admin | export_download | api_route | `app/api/ediel/regulated-supply-sources/[artifactId]/source/route.ts` / `gridex_regulated_supply.artifacts` | deny_403 | `app/api/ediel/regulated-supply-sources/[artifactId]/source/route.ts:6`<br>`app/api/ediel/regulated-supply-sources/[artifactId]/source/route.ts:7` | GAP | — | high |
| EDI-18 | tenant_b_admin | export_download | api_route | `app/api/ediel/requested-change-sources/[artifactId]/source/route.ts` / `gridex_requested_changes.artifacts` | deny_403 | `app/api/ediel/requested-change-sources/[artifactId]/source/route.ts:7`<br>`app/api/ediel/requested-change-sources/[artifactId]/source/route.ts:9` | COVERED | `__tests__/two-tenant-ediel-source-downloads.test.ts` | high |
| EDI-19 | tenant_b_admin | export_download | api_route | `app/api/ediel/supply-rescission-sources/[artifactId]/source/route.ts` / `gridex_supply_rescission.artifacts` | deny_403 | `app/api/ediel/supply-rescission-sources/[artifactId]/source/route.ts:5` | GAP | — | high |
| EDI-20 | tenant_b_admin | export_download | api_route | `app/api/ediel/customer-source-agreements/[artifactId]/source/route.ts` / `gridex_bilateral_customer_sources.artifacts` | deny_403 | `app/api/ediel/customer-source-agreements/[artifactId]/source/route.ts:6` | GAP | — ediel-bilateral-customer-source-http.test.ts has no foreign-tenant case. | high |

### partner_api

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| PAR-01 | tenant_b_api_client | read_by_id | api_route | `app/api/partner/v1/[[...path]]/route.ts` / `powers_of_attorney` | deny_404 | `lib/partner-api/core.ts:141`<br>`lib/partner-api/core.ts:898` | COVERED | `__tests__/partner-simple-poa-validity.test.ts`<br>`__tests__/partner-poa-status-without-document.test.ts` | critical |
| PAR-02 | tenant_b_api_client | export_download | storage | `app/api/partner/v1/[[...path]]/route.ts` / `customer_invoice_documents` | deny_404 | `lib/partner-api/simple.ts:491`<br>`lib/partner-api/simple.ts:518` | COVERED | `__tests__/partner-invoice-pdf-availability.test.ts` | critical |
| PAR-03 | tenant_b_api_client | read_list | api_route | `app/api/partner/v1/[[...path]]/route.ts` / `metering_values` | own_only | `lib/partner-api/simple.ts:1156`<br>`lib/partner-api/simple.ts:1172` | COVERED | `__tests__/partner-measurement-completeness.test.ts`<br>`__tests__/partner-current-metering-dto.test.ts` Measurement/metering series reads filter by the API client company; tests assert foreign-tenant series are excluded. | high |
| PAR-04 | anon | read_list | api_route | `app/api/partner/v1/[[...path]]/route.ts` / `integration_api_clients` | deny_401 | `lib/partner-api/core.ts:141`<br>`lib/integrations/apiAuth.ts:512` | GAP | — | medium |
| PAR-05 | tenant_b_api_client | read_list | api_route | `app/api/v1/events/route.ts` / `integration_api_clients` | own_only | `app/api/v1/events/route.ts:94`<br>`app/api/v1/events/route.ts:108` | GAP | — | high |
| PAR-06 | tenant_b_api_client | write | api_route | `app/api/partner/v1/[[...path]]/route.ts` / `customers` | deny_404 | `lib/partner-api/core.ts:141`<br>`lib/partner-api/core.ts:291` | GAP | — | high |
| PAR-07 | tenant_b_api_client | read_by_id | api_route | `app/api/v1/staff/customers/route.ts` / `company_memberships` | deny_403 | `lib/staff-api/context.ts:27`<br>`lib/staff-api/context.ts:133` | COVERED | `__tests__/staff-api-context.test.ts` Staff identity with membership in another company is rejected. | critical |
| PAR-08 | tenant_b_api_client | read_by_id | api_route | `app/api/partner/v1/[[...path]]/route.ts` / `customers` | deny_404 | `lib/partner-api/simple.ts:376`<br>`lib/partner-api/simple.ts:380` | COVERED | `__tests__/two-tenant-partner-resolve-customer.test.ts` | high |

### admin_pages

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| ADM-01 | anon | read_list | ui_route | `app/admin/layout.tsx` / `company_memberships` | redirect_login | `app/admin/layout.tsx:21`<br>`lib/admin/guards.ts:200`<br>`lib/admin/guards.ts:208` | COVERED | `__tests__/admin-guard-platform-admin-flag.test.ts`<br>`__tests__/admin-guard-denied-context-portal-redirect.test.ts` | high |
| ADM-02 | tenant_a_admin | read_list | ui_route | `app/admin/companies/page.tsx` / `companies` | redirect_away | `app/admin/companies/page.tsx:148`<br>`lib/admin/guards.ts:221` | PARTIAL | `__tests__/admin-guard-platform-admin-flag.test.ts` Guard denial of a tenant admin is tested; the companies page itself is not rendered in a test. | high |
| ADM-03 | tenant_b_admin | read_by_id | api_route | `app/api/admin/customer-documents/[documentId]/route.ts` / `company_memberships` | deny_403 | `lib/admin/apiGuards.ts:118` | COVERED | `__tests__/admin-api-current-permission-context.test.ts` Copied API guard is rechecked for the actual different company. | critical |
| ADM-04 | tenant_a_user | read_list | ui_route | `app/admin/messages/page.tsx` / `companies` | deny_403 | `lib/tenant/adminScope.ts:10`<br>`lib/tenant/adminScope.ts:56` | COVERED | `__tests__/tenant-read-scope-fail-closed.test.ts` Tenant user without active company never becomes an unfiltered read. | critical |
| ADM-05 | tenant_b_admin | write | rls | `company_memberships` (RLS) | deny_403 | `supabase/schema.sql:77690` | PARTIAL | `__tests__/db-05-tenant-end-access-revoke.test.ts` Helper-level only: db-05 proves the real gridex_can_read/write helpers revoke a removed membership (PGlite); it does not query tenant A rows as a tenant B member. | high |
| ADM-06 | tenant_b_admin | read_list | ui_route | `app/admin/layout.tsx` / `customers` | own_only | `app/admin/layout.tsx:21` | GAP | — No browser E2E logs in as tenant B and crawls tenant A ids; e2e/browser/zero-admin-crawler.spec.mjs is single-tenant. | critical |
| ADM-07 | tenant_b_admin | export_download | ui_route | `app/admin/analytics/export/route.ts` / `forecast_runs` | own_only | `app/admin/analytics/export/route.ts:27`<br>`app/admin/analytics/export/route.ts:30`<br>`app/admin/analytics/export/route.ts:40` | PARTIAL | `__tests__/analytics-pages-canonical-scope.test.ts`<br>`__tests__/analytics-deviations-export.test.ts` | high |
| ADM-08 | tenant_b_admin | export_download | ui_route | `app/admin/analytics/portfolio/export/route.ts` / `customers` | own_only | `app/admin/analytics/portfolio/export/route.ts:9`<br>`app/admin/analytics/portfolio/export/route.ts:14` | PARTIAL | `__tests__/customer-portfolio-page-scope.test.ts` | high |
| ADM-09 | tenant_b_admin | export_download | ui_route | `app/admin/whitelabel/portfolio/export/route.ts` / `white_label_platform_memberships` | deny_404 | `app/admin/whitelabel/portfolio/export/route.ts:13`<br>`app/admin/whitelabel/portfolio/export/route.ts:23`<br>`app/admin/whitelabel/portfolio/export/route.ts:24`<br>`lib/analytics/customerPortfolio.ts:151` | COVERED | `__tests__/two-tenant-whitelabel-portfolio-export.test.ts` | critical |
| ADM-10 | tenant_b_admin | export_download | ui_route | `app/admin/gdpr/ledger/route.ts` / `customer_erasure_ledger` | deny_403 | `app/admin/gdpr/ledger/route.ts:14`<br>`app/admin/gdpr/ledger/route.ts:17` | GAP | — | high |
| ADM-11 | tenant_a_admin | export_download | api_route | `app/api/admin/ediel/supplier-contacts/export/route.ts` / `platform_actor_contacts` | redirect_away | `app/api/admin/ediel/supplier-contacts/export/route.ts:14` | GAP | — Platform-only market actor data. | medium |
| ADM-12 | tenant_a_admin | export_download | api_route | `app/api/admin/ediel/route-readiness/export/route.ts` / `gridex_route_readiness_v` | redirect_away | `app/api/admin/ediel/route-readiness/export/route.ts:14` | GAP | — | medium |
| ADM-13 | tenant_b_admin | export_download | api_route | `app/api/admin/ediel/contract-originals/route.ts` / `gridex_contract_source_intake.artifacts` | deny_403 | `app/api/admin/ediel/contract-originals/route.ts:14`<br>`lib/ediel/production/contractOriginalSourceIntake.ts:24`<br>`lib/ediel/production/contractOriginalSourceIntake.ts:25`<br>`lib/ediel/production/contractOriginalSourceIntake.ts:26`<br>`lib/ediel/production/contractOriginalSourceIntake.ts:30` | GAP | — Guard lives in the lib session(): requireAdminActionAccess (communication/customers/contracts read or write, plus ediel.source.review for review), requires actor.companyId, write-operational check, and binds the RPC to p_company_id=actor.companyId. GAP only for a cross-company test. | critical |
| ADM-14 | tenant_a_admin | export_download | ui_route | `app/admin/platform/actor-testing/[companyId]/evidence/csv/route.ts` / `actor_test_results` | redirect_away | `app/admin/platform/actor-testing/[companyId]/evidence/csv/route.ts:11`<br>`app/admin/platform/actor-testing/[companyId]/evidence/csv/route.ts:13` | GAP | — Platform-admin only; companyId path param is then trusted (acceptable for platform scope). | high |
| ADM-15 | tenant_a_admin | export_download | ui_route | `app/admin/platform/actor-testing/[companyId]/evidence/pdf/route.ts` / `actor_test_results` | redirect_away | `app/admin/platform/actor-testing/[companyId]/evidence/pdf/route.ts:17`<br>`app/admin/platform/actor-testing/[companyId]/evidence/pdf/route.ts:19` | GAP | — | high |
| ADM-16 | tenant_b_admin | export_download | ui_route | `app/admin/whitelabel/actor-testing/[companyId]/evidence/csv/route.ts` / `actor_test_results` | deny_403 | `app/admin/whitelabel/actor-testing/[companyId]/evidence/csv/route.ts:12`<br>`app/admin/whitelabel/actor-testing/[companyId]/evidence/csv/route.ts:14`<br>`app/admin/whitelabel/actor-testing/[companyId]/evidence/csv/route.ts:15`<br>`lib/ediel/actorTesting.ts:886`<br>`lib/ediel/actorTesting.ts:897` | GAP | — IDOR candidate on [companyId]: guard does check that the company belongs to a white-label platform where the user is active owner/admin; no test asserts it. | critical |
| ADM-17 | tenant_b_admin | export_download | ui_route | `app/admin/whitelabel/actor-testing/[companyId]/evidence/pdf/route.ts` / `actor_test_results` | deny_403 | `app/admin/whitelabel/actor-testing/[companyId]/evidence/pdf/route.ts:18`<br>`app/admin/whitelabel/actor-testing/[companyId]/evidence/pdf/route.ts:20`<br>`app/admin/whitelabel/actor-testing/[companyId]/evidence/pdf/route.ts:21` | GAP | — | critical |
| ADM-18 | tenant_b_admin | export_download | ui_route | `app/admin/whitelabel/actor-testing/[companyId]/evidence/raw/route.ts` / `actor_test_results` | deny_403 | `app/admin/whitelabel/actor-testing/[companyId]/evidence/raw/route.ts:12`<br>`app/admin/whitelabel/actor-testing/[companyId]/evidence/raw/route.ts:14`<br>`app/admin/whitelabel/actor-testing/[companyId]/evidence/raw/route.ts:15` | GAP | — Same guard as ADM-16/17 (company must belong to a white-label platform where the user is active owner/admin). | critical |
| ADM-19 | tenant_a_admin | export_download | ui_route | `app/admin/platform/actor-testing/[companyId]/evidence/raw/route.ts` / `actor_test_results` | redirect_away | `app/admin/platform/actor-testing/[companyId]/evidence/raw/route.ts:11`<br>`app/admin/platform/actor-testing/[companyId]/evidence/raw/route.ts:13` | GAP | — Same guard as ADM-14/15: platform-admin only. | high |
