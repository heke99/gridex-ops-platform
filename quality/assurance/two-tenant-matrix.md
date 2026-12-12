# Two-tenant cross-isolation matrix (GRIDEX-OPS-ASSURANCE-001, step 1)

Base: `origin/main` `ff601797f`. Machine-readable source: [`two-tenant-fixtures.json`](two-tenant-fixtures.json).
Validated by `__tests__/two-tenant-matrix-manifest.test.ts` (no live DB): every row's route exists under `app/`,
every table exists in `supabase/schema.sql`, every `file:line` is in range, every cited test file exists,
and the coverage column here matches the manifest.

Single-tenant browser E2E exists (`e2e/browser/*.spec.mjs`). No browser or HTTP-level spec logs in as tenant B
and requests tenant A ids. The existing cross-tenant proof is unit/PGlite-level tests (cited below).

## Fixtures (synthetic only, no PII, no secrets)

- `tenant_a` = `00000000-0000-4000-8000-00000000000a`, `tenant_b` = `00000000-0000-4000-8000-00000000000b`.
- Actors: `tenant_a_admin`, `tenant_a_user`, `tenant_b_admin`, `tenant_b_customer` (portal identity via B's
  integration client), `tenant_b_api_client` (partner/staff/website key owned by B), `platform_admin`, `anon`.
- Every row assumes the target record is owned by tenant A; the actor is the one listed.

## Coverage levels

- **COVERED**: an existing test calls real code (route, or the lib function the route delegates to) and asserts this
  actor/operation/outcome against a foreign-tenant fixture.
- **PARTIAL**: an existing test exercises the same guard or a sibling operation, but not this exact combination.
- **GAP**: no existing test asserts this combination.

Totals: 60 rows; 27 COVERED, 12 PARTIAL, 21 GAP.

## Highest-risk GAPs (recommended next PRs)

1. **INV-03** – portal invoice attachment download for another tenant's invoice
   (`app/api/v1/customer/invoices/[id]/route.ts:118,135`). Code scopes by `company_id`; nothing asserts it.
2. **DOC-01** – admin customer-document signed URL for a document row of another company
   (`app/api/admin/customer-documents/[documentId]/route.ts:56,68`). Only the storage-path variant is tested.
3. **CON-04** – admin contract-document download for another company
   (`app/api/admin/customer-contract-documents/[documentId]/route.ts:42`). Only storage-path variant tested.
4. **ADM-06** – no browser E2E with two real tenants; `zero-admin-crawler.spec.mjs` crawls as one tenant.
5. **COM-02 / AUD-03** – RLS SELECT on `communication_logs` and `audit_logs` as an `authenticated` tenant-B user
   (`supabase/schema.sql:229227`, `:228693`, `:228711`). No PGlite test sets an authenticated B session against A rows.

Also notable: **EDI-02** (Ediel message list, `app/admin/messages/page.tsx:142`), **EDI-05** (delivery-reports),
**PAR-05** (`/api/v1/events` own-only), **INV-04** (admin invoice detail).

## Observations (not defects)

- `app/api/admin/mail-review/[id]/attachments/[part]/route.ts:14` reads `manual_inbound_messages` without a
  company filter. Safe today only because line 11 restricts the route to platform admins (COM-03, covered).
- `app/admin/messages/page.tsx:142-146` has no `else` for tenant users without a company; this is fail-closed
  because `tenantReadCompanyId` throws first (`lib/tenant/adminScope.ts:56`, ADM-04 covered).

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

### contracts

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| CON-01 | tenant_b_admin | read_list | ui_route | `app/admin/contracts/page.tsx` / `customer_contracts` | own_only | `app/admin/contracts/page.tsx:870`<br>`app/admin/contracts/page.tsx:928`<br>`app/admin/contracts/page.tsx:241` | COVERED | `__tests__/admin-remaining-pages-canonical-scope.test.ts` | high |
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
| COM-02 | tenant_b_admin | read_list | rls | `communication_logs` (RLS) | empty | `supabase/schema.sql:229227`<br>`supabase/schema.sql:77690` | GAP | — | high |
| COM-03 | tenant_a_admin | export_download | api_route | `app/api/admin/mail-review/[id]/attachments/[part]/route.ts` / `manual_inbound_messages` | deny_403 | `app/api/admin/mail-review/[id]/attachments/[part]/route.ts:11` | COVERED | `__tests__/manual-mail-review-attachment-access.test.ts` Unscoped manual_inbound_messages read (line 14) is safe only because line 11 restricts it to platform admins. | critical |
| COM-04 | platform_admin | export_download | api_route | `app/api/admin/mail-review/[id]/attachments/[part]/route.ts` / `manual_inbound_messages` | allow | `app/api/admin/mail-review/[id]/attachments/[part]/route.ts:14` | COVERED | `__tests__/manual-mail-review-attachment-access.test.ts` | low |
| COM-05 | tenant_b_customer | read_list | api_route | `app/api/v1/customer/notifications/route.ts` / `customer_notifications` | own_only | `app/api/v1/customer/notifications/route.ts:19`<br>`app/api/v1/customer/notifications/route.ts:22` | GAP | — | medium |

### audit_events

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| AUD-01 | tenant_b_admin | read_list | ui_route | `app/admin/audit/page.tsx` / `audit_logs` | own_only | `app/admin/audit/page.tsx:50`<br>`app/admin/audit/page.tsx:63`<br>`app/admin/audit/page.tsx:74` | PARTIAL | `__tests__/admin-remaining-pages-canonical-scope.test.ts` Page is in the canonical-scope sweep as 'global'; a B-only fixture asserting no A rows is absent. | high |
| AUD-02 | platform_admin | read_list | ui_route | `app/admin/audit/page.tsx` / `audit_logs` | allow | `app/admin/audit/page.tsx:56`<br>`app/admin/audit/page.tsx:64` | PARTIAL | `__tests__/admin-remaining-pages-canonical-scope.test.ts` | low |
| AUD-03 | tenant_b_admin | read_list | rls | `audit_logs` (RLS) | empty | `supabase/schema.sql:228693`<br>`supabase/schema.sql:228711` | GAP | — | high |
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

### partner_api

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| PAR-01 | tenant_b_api_client | read_by_id | api_route | `app/api/partner/v1/[[...path]]/route.ts` / `powers_of_attorney` | deny_404 | `lib/partner-api/core.ts:141`<br>`lib/partner-api/core.ts:898` | COVERED | `__tests__/partner-simple-poa-validity.test.ts`<br>`__tests__/partner-poa-status-without-document.test.ts` | critical |
| PAR-02 | tenant_b_api_client | export_download | storage | `app/api/partner/v1/[[...path]]/route.ts` / `customer_invoice_documents` | deny_404 | `lib/partner-api/simple.ts:491`<br>`lib/partner-api/simple.ts:518` | COVERED | `__tests__/partner-invoice-pdf-availability.test.ts` | critical |
| PAR-03 | tenant_b_api_client | read_list | api_route | `app/api/partner/v1/[[...path]]/route.ts` / `customers` | own_only | `lib/partner-api/simple.ts:376`<br>`lib/partner-api/simple.ts:380` | COVERED | `__tests__/partner-measurement-completeness.test.ts`<br>`__tests__/partner-current-metering-dto.test.ts` | high |
| PAR-04 | anon | read_list | api_route | `app/api/partner/v1/[[...path]]/route.ts` / `integration_api_clients` | deny_401 | `lib/partner-api/core.ts:141`<br>`lib/integrations/apiAuth.ts:512` | GAP | — | medium |
| PAR-05 | tenant_b_api_client | read_list | api_route | `app/api/v1/events/route.ts` / `integration_api_clients` | own_only | `app/api/v1/events/route.ts:94`<br>`app/api/v1/events/route.ts:108` | GAP | — | high |
| PAR-06 | tenant_b_api_client | write | api_route | `app/api/partner/v1/[[...path]]/route.ts` / `customers` | deny_404 | `lib/partner-api/core.ts:141`<br>`lib/partner-api/core.ts:291` | GAP | — | high |
| PAR-07 | tenant_b_api_client | read_by_id | api_route | `app/api/v1/staff/customers/route.ts` / `company_memberships` | deny_403 | `lib/staff-api/context.ts:27`<br>`lib/staff-api/context.ts:133` | COVERED | `__tests__/staff-api-context.test.ts` Staff identity with membership in another company is rejected. | critical |

### admin_pages

| ID | Actor | Operation | Surface | Path / table | Expected | Evidence | Coverage | Tests | Risk |
|---|---|---|---|---|---|---|---|---|---|
| ADM-01 | anon | read_list | ui_route | `app/admin/layout.tsx` / `company_memberships` | redirect_login | `app/admin/layout.tsx:21`<br>`lib/admin/guards.ts:200`<br>`lib/admin/guards.ts:208` | COVERED | `__tests__/admin-guard-platform-admin-flag.test.ts`<br>`__tests__/admin-guard-denied-context-portal-redirect.test.ts` | high |
| ADM-02 | tenant_a_admin | read_list | ui_route | `app/admin/companies/page.tsx` / `companies` | redirect_away | `app/admin/companies/page.tsx:148`<br>`lib/admin/guards.ts:221` | PARTIAL | `__tests__/admin-guard-platform-admin-flag.test.ts` Guard denial of a tenant admin is tested; the companies page itself is not rendered in a test. | high |
| ADM-03 | tenant_b_admin | read_by_id | api_route | `app/api/admin/customer-documents/[documentId]/route.ts` / `company_memberships` | deny_403 | `lib/admin/apiGuards.ts:118` | COVERED | `__tests__/admin-api-current-permission-context.test.ts` Copied API guard is rechecked for the actual different company. | critical |
| ADM-04 | tenant_a_user | read_list | ui_route | `app/admin/messages/page.tsx` / `companies` | deny_403 | `lib/tenant/adminScope.ts:10`<br>`lib/tenant/adminScope.ts:56` | COVERED | `__tests__/tenant-read-scope-fail-closed.test.ts` Tenant user without active company never becomes an unfiltered read. | critical |
| ADM-05 | tenant_b_admin | write | rls | `company_memberships` (RLS) | deny_403 | `supabase/schema.sql:77690` | COVERED | `__tests__/db-05-tenant-end-access-revoke.test.ts` Removed membership loses read/write through the real helper SQL (PGlite). | high |
| ADM-06 | tenant_b_admin | read_list | ui_route | `app/admin/layout.tsx` / `customers` | own_only | `app/admin/layout.tsx:21` | GAP | — No browser E2E logs in as tenant B and crawls tenant A ids; e2e/browser/zero-admin-crawler.spec.mjs is single-tenant. | critical |
