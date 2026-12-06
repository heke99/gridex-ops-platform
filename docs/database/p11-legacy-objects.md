# P11: aktiva legacy-tabeller, oanvända objekt och masterdata-historik

Underlag till ägarbeslut P11 (2026-12-03). Produktionen lästes **read-only** 2026-12-04 (bara SELECT;
utdata är antal och katalogdefinitioner, inga personuppgifter). Källa för klassningen: drift-rapporten,
klass (a) (`po_tables_refs`), kontrollerad mot faktisk `origin/main` (`0949a053b`).

## 1. Kodrefererade tabeller som bara finns i produktionen

Rapporten talar om "11 kodrefererade relationer". En ny genomgång av `app/`, `lib/`, `components/` och `scripts/`
mot de 66 produktionsunika relationerna ger **16 tabeller** och **4 rapportvyer** med kodreferenser.
Raderna är exakta `count(*)`.

| tabell | funktion / kod | rader | skrivväg i koden | status | åtgärd i denna PR |
|---|---|---|---|---|---|
| `customer_import_batches` | kundimport med granskningskö: `app/admin/customers/actions.part-3.ts`, `actions.part-4.ts`, `imports/page.tsx`, `lib/customers/importHistory.ts` | 0 | insert/update | aktiv | versionsstyrs (`20261204163000`) |
| `customer_import_rows` | samma | 0 | insert/update | aktiv | versionsstyrs |
| `production_route_wizard_runs` | go-live-routguide: `app/admin/platform/go-live/[companyId]/route-wizard/actions.ts`, `page.tsx` | 5 | insert | aktiv | versionsstyrs |
| `tenant_governance_events` | journal för paus och användarstyrning: `lib/tenant/governance.ts` | 34 | insert | aktiv | versionsstyrs |
| `ediel_test_customers`, `_expected_acks`, `_expected_values`, `_facilities`, `_field_values`, `_metering_points` | import av Ediel-testdata: `app/admin/ediel/system-tests/actions.part-3.ts` (kastar fel om tabellen saknas) | 0 | insert | aktiv (plattformsadmin) | versionsstyrs |
| `white_label_platforms`, `white_label_platform_memberships` | white-label: `app/admin/platform/white-labels/page.tsx`, `lib/ediel/actorTesting.ts`, `lib/analytics/customerPortfolio.ts`; repo-funktioner `gridex_list_readable_whitelabel_platforms`, `gridex_user_can_read_whitelabel_platform`, `gridex_assign_company_to_whitelabel` | 0 | bara via RPC (ingen väg skapar plattformar) | aktiv kod, ingen data | versionsstyrs i egen PR (`20261207400000_capture_white_label_tables.sql`): tabellerna, `companies.white_label_platform_id` med FK och index, `gridex_user_has_white_label_admin_membership(uuid)` och triggern `gridex_guard_company_white_label_platform`. Samma mönster som `20261204163000`: skapa om saknas, annars jämför mot produktionens fingeravtryck (read-only 2026-12-05, matchar) och avbryt vid avvikelse. Läsregler oförändrade: plattform för plattformsadmin eller aktiv medlem, medlemskap för admin, användaren själv eller owner/admin på samma plattform; skrivning bara plattformsadmin |
| `billing_partner_customers` | läses i `app/admin/companies/[id]/page.tsx:327`, `lib/admin/websiteIntegrationOps.ts:684` | 0 | ingen | avvecklad (läses bara) | koppla bort först (2.) |
| `tenant_email_sender_profiles` | `lib/tenant/emailBranding.ts:38` (`getVerifiedSenderProfile`, tål 42P01) | 0 | ingen | avvecklad | koppla bort först |
| `customer_sync_events` | `lib/tenant/controlTower.ts:113` (`safeCount`) | 0 | ingen | avvecklad | koppla bort först |
| `auth_provisioning_events` | `app/admin/system/auth-diagnostics/page.tsx:51` (`safeCount`) | 0 | ingen | avvecklad | koppla bort först |

Rapportvyer med kodreferens, utan klientanrop i `pg_stat_statements` sedan 2026-10-20:
- `gridex_batch3_role_action_security_v`, `gridex_batch4c_role_action_security_v`, `gridex_customer_intake_security_report_v`: används i `app/admin/customers/tenant-test/page.tsx`.
- `gridex_batch_2c_rls_policy_report_v`: används i `lib/operations/batch2cAutomation.ts` och `app/admin/platform/security/page.tsx`.

Alla fyra är avvecklade diagnosvyer. Koden kopplas bort innan vyerna tas bort.

### Migrationen `20261204163000_capture_active_legacy_tables_p11.sql`
- **Varje tabell.** Den skapas bara om den saknas. Därefter jämförs alltid den faktiska katalogen med produktionens fingeravtryck: kolumner, typer, NOT NULL, default, constraints, index, RLS och policyer. Avvikelser avbryter migrationen.
- **Produktion.** Read-only-kontroll 2026-12-04: alla 10 fingeravtryck matchar, triggrarna finns och klassificeringen finns. Migrationen är alltså en no-op.
- **Nyinstallation.** Tabellerna skapas med produktionens definition. Avsiktlig skillnad: `authenticated` får `arwd` i stället för `arwdDxtm`, eftersom TRUNCATE inte omfattas av RLS (P9). Båda ACL-varianterna godtas.
- **Triggrar.** `gridex_history_truncate_guard` skapas alltid. `*_tenant_operational_guard_trg` (P1) och `gridex_audit_*` (P4) skapas bara när funktionerna finns. När P1 och P4 fångar funktionerna i kedjan ska de inkludera de här tabellerna.

## 2. Avvecklade tabeller: koppla bort först (ingen DROP i denna PR)
1. `billing_partner_customers`: ta bort läsningen i `app/admin/companies/[id]/page.tsx:327` och `lib/admin/websiteIntegrationOps.ts:684`. Uppdatera texten i `scripts/gridex-batch-7-website-foundation-regression.cjs` (kontrollerar bara migrationstext).
2. `tenant_email_sender_profiles`: ta bort `getVerifiedSenderProfile` i `lib/tenant/emailBranding.ts`. Avsändaren kommer i dag från `tenant_email_domains` och mallarna. Tabellen har en FK till `tenant_email_domains`.
3. `customer_sync_events`: ta bort `safeCount('customer_sync_events')` i `lib/tenant/controlTower.ts`. Tabellen har `customer_sync_events_tenant_operational_guard_trg` och ett trunkeringsskydd.
4. `auth_provisioning_events`: ta bort räknaren i `app/admin/system/auth-diagnostics/page.tsx`.
5. De fyra rapportvyerna: ta bort `tenant-test/page.tsx`, `batch2cAutomation.ts` och läsningen i `platform/security/page.tsx`.
6. Jobb och integrationer: inga Vercel-cron-jobb eller edge functions refererar tabellerna. `pg_cron` är inte installerat. `pg_stat_statements` sedan 2026-10-20 visar inga anrop från `service_role`, `authenticated` eller `anon` mot dem.

Därefter går tabellerna in i samma DROP-process som i avsnitt 3.

## 3. Oanvända objekt: bevis per objekt
Metod, read-only i produktion:
- Exakt `count(*)`.
- Inkommande FK.
- `pg_depend` via `pg_rewrite`, det vill säga beroende vyer. En generell `pg_depend`-genomgång hittade inga andra externa beroenden än `gridex_db3_final_readiness_v` → gap-vyerna.
- Funktioner vars `prosrc` nämner objektet.
- Triggrar och policyer.
- Kodreferenser i `app/`, `lib/`, `components/`, `jobs/`, `scripts/`, `supabase/functions/`, `e2e/` och `__tests__/`.
- Klientroller i `pg_stat_statements`, nollställd 2026-10-20 23:01 UTC.

Jobb: `pg_cron` saknas. Inga träffar i `vercel.json` eller edge functions. Skriptreferenserna i `scripts/gridex-supabase-advisors-hardening-regression.cjs`, `scripts/security-audit-rbac.mjs` och `scripts/gridex-batch-7-website-foundation-regression.cjs` kontrollerar bara migrationstext och är inga anrop vid körning.

| objekt | typ | rader | inkommande FK / beroende vyer | funktioner som nämner objektet | triggrar | policyer | kodreferenser (utanför migrationer) | klientanrop i pg_stat_statements sedan 2026-10-20 | beslut |
|---|---|---|---|---|---|---|---|---|---|
| `access_logs` | r | 0 | inga | inga | 1 (gridex_guard_history_truncate_v1) | 11 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `billing_disputes` | r | 0 | inga | inga | 1 (gridex_guard_history_truncate_v1) | 12 | scripts/gridex-batch-7-website-foundation-regression.cjs | inga | DROP-kandidat (tom, inga beroenden) |
| `billing_readiness_flags` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `company_billing_volume_overview` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `company_go_live_reviews` | r | 1 | inga | inga | 1 (gridex_guard_history_truncate_v1) | 12 | inga | inga | behålls: har data |
| `customer_external_auth_links` | r | 0 | inga | inga | 1 (gridex_guard_history_truncate_v1) | 0 | scripts/gridex-supabase-advisors-hardening-regression.cjs | inga | DROP-kandidat (tom, inga beroenden) |
| `customer_notes` | r | 0 | inga | inga | 1 (gridex_guard_history_truncate_v1) | 5 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `customer_timeline_events` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `data_quality_findings` | r | 0 | inga | inga | 1 (gridex_guard_history_truncate_v1) | 5 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `document_parse_jobs` | r | 0 | inga | inga | 1 (gridex_guard_history_truncate_v1) | 0 | scripts/gridex-supabase-advisors-hardening-regression.cjs | inga | DROP-kandidat (tom, inga beroenden) |
| `ediel_ai_list_jobs` | r | 0 | inga | inga | 1 (set_updated_at_timestamp) | 4 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `ediel_file_exchange_runs` | r | 0 | inga | inga | 0  | 4 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `ediel_instruction_runtime_scope_v` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `ediel_message_rules_cleanup_audit` | r | 9 | inga | inga | 0  | 4 | inga | inga | behålls: har data |
| `ediel_messages_ack_overdue_v` | v | – | inga | gridex_ediel_runtime_summary() | 0  | 0 | inga | inga | behålls: har beroenden |
| `ediel_outbound_route_candidates_v` | v | – | inga | gridex_ediel_unresolved_summary() | 0  | 0 | inga | inga | behålls: har beroenden |
| `ediel_retry_candidates_v` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `ediel_unresolved_outbound_v` | v | – | inga | gridex_ediel_unresolved_summary() | 0  | 0 | inga | inga | behålls: har beroenden |
| `gridex_archived_customer_registry_rows` | r | 0 | inga | gridex_db4b_archive_customer_registry_row(text,text,boolean,text) | 0  | 4 | inga | inga | behålls: har beroenden |
| `gridex_batch7a_foundation_readiness_v` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_batch_2b_rls_status_v` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_db3_final_readiness_v` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_db3_rbac_snapshot_v` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_db3_tenant_data_gaps_v` | v | – | gridex_db3_final_readiness_v | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_db3_tenant_policy_gaps_v` | v | – | gridex_db3_final_readiness_v | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_db4b_customer_registry_visibility_v` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_debug_batch2_rbac_v` | v | – | – | – | – | – | – | – | redan borttagen i produktion (20261202060200) |
| `gridex_debug_batch2_tenant_policy_gaps_v` | v | – | inga | inga | 0  | 0 | scripts/security-audit-rbac.mjs | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_debug_step1_2_schema_alignment_v` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_rbac_tenant_audit_summary` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_runtime_capabilities_v` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_sensitive_action_audit_coverage_v` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_tenant_runtime_readiness` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_user_auth_integrity_v` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `gridex_wrong_project_cleanup_backup` | r | 40 | inga | inga | 0  | 4 | inga | inga | behålls: har data |
| `metering_billing_audit_overview` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `onboarding_choices` | r | 0 | inga | select_onboarding_start_path(uuid,text) complete_core_onboarding(uuid) | 1 (gridex_guard_history_truncate_v1) | 0 | scripts/gridex-supabase-advisors-hardening-regression.cjs | inga | behålls: har beroenden |
| `onboarding_sessions` | r | 0 | onboarding_steps:onboarding_steps_session_id_fkey onboarding_choices:onboarding_choices_session_id_fkey | select_onboarding_start_path(uuid,text) complete_core_onboarding(uuid) | 1 (gridex_guard_history_truncate_v1) | 0 | scripts/gridex-supabase-advisors-hardening-regression.cjs | inga | behålls: har beroenden |
| `onboarding_steps` | r | 0 | inga | select_onboarding_start_path(uuid,text) complete_core_onboarding(uuid) | 1 (gridex_guard_history_truncate_v1) | 0 | scripts/gridex-supabase-advisors-hardening-regression.cjs | inga | behålls: har beroenden |
| `page_performance_budgets` | r | 5 | inga | inga | 0  | 1 | inga | inga | behålls: har data |
| `platform_grid_owner_readiness_v` | v | – | inga | inga | 0  | 0 | scripts/gridex-supabase-advisors-hardening-regression.cjs | inga | DROP-kandidat (tom, inga beroenden) |
| `platform_session_revocations` | r | 0 | inga | inga | 0  | 4 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `platform_tenant_governance_overview` | v | – | inga | inga | 0  | 0 | inga | inga | DROP-kandidat (tom, inga beroenden) |
| `sites` | r | 0 | inga | gridex_commit_customer_site_address(uuid,uuid,uuid,text,text,text,text,text,text,text,text,text,text,jsonb,uuid) gridex_manual_reply_source_matches_v2(jsonb,jsonb,boolean) gridex_apply_manual_multi_site_reply_v1(uuid,uuid,uuid,jsonb) gridex_get_customer_card(uuid) gridex_rebuild_company_analytics_month(uuid,date) gridex_delete_test_customer_v1(uuid,uuid,uuid) gridex_invoice_groups.project_frozen_full_credit_v1(jsonb) gridex_invoice_groups.project_test_replacement_money_v1(jsonb) gridex_invoice_groups.freeze_customer_document() gridex_invoice_groups.verified_neutral_file_source(uuid,uuid,text) gridex_register_grouped_invoice_correction_v1(uuid,uuid,uuid,uuid,uuid,uuid,text) gridex_staff_role_profile_v1(text) gridex_customer_segments_page_v1(uuid,text,text,integer,integer) gridex_received_reading_expectations.apply_before_live_followup_v1(uuid,uuid,uuid,integer[]) gridex_complete_facility_response(uuid,uuid,uuid,text,uuid,text,text,text,text,uuid,jsonb,text) | 1 (gridex_guard_history_truncate_v1) | 5 | __tests__/admin-business-settings-visibility.test.ts __tests__/admin-customer-ai-list-shortcut.test.ts __tests__/admin-operations-customer-sync-readiness.test.ts __tests__/admin-remaining-pages-canonical-scope.test.ts __tests__/admin-support-business-view.test.ts __tests__/analytics-final-audit-regression.test.ts __tests__/billing-history-request.test.ts __tests__/business-final-audit-regression.test.ts __tests__/cis-control-actions-canonical-scope.test.ts __tests__/consolidated-invoice-billing-configuration-freeze.test.ts __tests__/consolidated-invoice-payment-terms-minimum-sql.test.ts __tests__/consolidated-invoice-price-area.test.ts __tests__/credit-original-link-sql.test.ts __tests__/customer-api-operation-contracts.test.ts __tests__/customer-api-site-metering-links.test.ts __tests__/customer-consumption-routes.test.ts __tests__/customer-info-business-visibility.test.ts __tests__/customer-merge-partner-idempotency.test.ts __tests__/customer-operations-summary-completeness.test.ts __tests__/customer-poa-site-readiness.test.ts __tests__/customer-portal-read-audit-outcome.test.ts __tests__/customer-portal-site-address.test.ts __tests__/customer-portal-table-cursor-errors.test.ts __tests__/customer-profile-address-public-response.test.ts __tests__/customer-profile-address-transaction.test.ts __tests__/customer-profile-contacts-business-view.test.ts __tests__/customer-profile-update-receipt-case-atomic.test.ts __tests__/customer-profile-update-receipt-recovery.test.ts __tests__/customer-registry-hydration-performance.test.ts __tests__/customer-site-address-proposal-status.test.ts __tests__/customer-sites-business-view.test.ts __tests__/customer-switches.test.ts __tests__/customer-sync-profile-patch.test.ts __tests__/dashboard-render-performance.test.ts __tests__/ediel-ai-page-company-scope.test.ts __tests__/ediel-customer-response-projection.test.ts __tests__/ediel-h-original-identity-forward.test.ts __tests__/ediel-inbound-attachment-una-single-interchange.test.ts __tests__/ediel-ops-02-customer-card-process-decision.test.ts __tests__/ediel-permission-market-consumers.test.ts __tests__/ediel-process-next-action-view.test.ts __tests__/ediel-sc-016-partial-permission-membership.test.ts __tests__/ediel-sc-022-overdue-contact-effects.test.ts __tests__/ediel-sc-055-wrong-legal-ack-isolation.test.ts __tests__/ediel-utilts-err-gateway.test.ts __tests__/ediel-z01-worker-authorization-order.test.ts __tests__/ediel-z13-ack-customer-waiting-sql.test.ts __tests__/ediel-z14-original-purpose-sql.test.ts __tests__/full-credit-frozen-group-projection.test.ts __tests__/gui057-customer-destinations.test.ts __tests__/inbound-review-manual-inbound-retry.test.ts __tests__/invoice-test-center-archive-preimport.test.ts __tests__/k23-portal-move-out-page.test.ts __tests__/k27-handler-case-to-customer-card.test.ts __tests__/manual-commercial-terms.test.ts __tests__/manual-mail-atomic-application.test.ts __tests__/manual-mail-automatic-ingestion.test.ts __tests__/manual-mail-document-routing.test.ts __tests__/manual-mail-multi-site-application.test.ts __tests__/manual-mail-multi-site-sql.test.ts __tests__/metering-business-data.test.ts __tests__/move-out-single-active-concurrency-native.test.ts __tests__/openapi-current-contract-completeness.test.ts __tests__/ops-1711-46-cancellation-lifecycle.test.ts __tests__/partner-api-surface.test.ts __tests__/partner-invoice-visibility-and-stockholm-dates.test.ts __tests__/partner-measurement-completeness.test.ts __tests__/poa-validity-boundary.test.ts __tests__/portal-bundle-audit-status.test.ts __tests__/portal-invoice-terminal-payment-display.test.ts __tests__/portal-overview-query-budget.test.ts __tests__/portal-power-of-attorney-validity.test.ts __tests__/portal-site-grid-owner-name.test.ts __tests__/portal-site-overview-pagination.test.ts __tests__/portal-site-supply-status.test.ts __tests__/portal-supplier-switch-readiness.test.ts __tests__/portal-supplier-switch-status.test.ts __tests__/portal-switch-status-binding.test.ts __tests__/proof-ops-customer-billing-card-status.test.ts __tests__/public-api-portal-bundle-dependencies.test.ts __tests__/remaining-register-audit-regression.test.ts __tests__/scenario-portal-contract-site-terms.test.ts __tests__/scenario-portal-switch-hold-move-states.test.ts __tests__/scenario-portal-switch-queued-confirmed.test.ts __tests__/site0103-ended-supply-history-route.test.ts __tests__/staff-api-customer-routes.test.ts __tests__/staff-api-customers.test.ts __tests__/staff-api-developer-guide-identity.test.ts __tests__/tenantservice-ui-workspace.test.ts __tests__/unresolved-outbound-business-visibility.test.ts __tests__/website-api-operation-contracts.test.ts __tests__/work-queue-customer-href.test.ts app/(portal-detail)/portal/fakturor/[id]/page.tsx app/admin/analytics/page.tsx app/admin/billing/ai-parser/page.tsx app/admin/billing/quality/page.tsx app/admin/cis/actions.ts app/admin/customer-cases/[caseId]/page.tsx app/admin/customer-info-requests/CustomerResourceSelects.tsx app/admin/customer-info-requests/page.tsx app/admin/customers/[id]/actions.part-1.ts app/admin/customers/[id]/actions.part-2.ts app/admin/customers/[id]/grid-owner-import-actions.ts app/admin/customers/[id]/page.part-1.tsx app/admin/customers/[id]/page.part-2.tsx app/admin/customers/[id]/page.part-4.tsx app/admin/customers/[id]/profile-actions.part-1.ts app/admin/customers/[id]/profile-actions.part-2.ts app/admin/customers/[id]/workspaceGroups.ts app/admin/customers/actions.part-2.ts app/admin/customers/page.part-1.tsx app/admin/customers/page.part-2.tsx app/admin/ediel/ai-list/page.tsx app/admin/inbound-mail/[id]/page.tsx app/admin/operations/actions.ts app/admin/operations/control-actions.ts app/admin/operations/integrity/page.tsx app/admin/operations/page.tsx app/admin/operations/ready-to-execute/page.tsx app/admin/operations/switches/page.tsx app/admin/operations/sync/page.tsx app/admin/operations/tasks/page.tsx app/admin/outbound/missing-billing-underlays/page.tsx app/admin/outbound/unresolved/UnresolvedRequestsList.tsx app/admin/outbound/unresolved/helpers.ts app/admin/outbound/unresolved/page.tsx app/admin/page.tsx app/admin/platform/usage/page.tsx app/api/v1/customer/portal-bundle/route.ts app/api/v1/customer/profile-update/route.ts app/api/v1/customer/sites/route.ts app/developers/customer-portal-api/page.tsx app/developers/staff-api/page.tsx app/portal/anlaggningar/page.tsx app/portal/avtal/page.tsx app/portal/forbrukning/page.tsx app/portal/komplettera/page.tsx app/portal/page.tsx components/admin/customers/CustomerAuditSection.tsx components/admin/customers/CustomerAuthorizationDocumentsCard.tsx components/admin/customers/CustomerBillingMeteringCard.tsx components/admin/customers/CustomerBusinessActionsCard.tsx components/admin/customers/CustomerContactsAddressesCard.tsx components/admin/customers/CustomerDataRequestsCard.tsx components/admin/customers/CustomerDeliveryCaseLinks.tsx components/admin/customers/CustomerEdielOperationsCard.tsx components/admin/customers/CustomerFacilityWorkflowCard.tsx components/admin/customers/CustomerOperationsCard.tsx components/admin/customers/CustomerSitesBusinessView.tsx components/admin/customers/CustomerSwitchCreatePanel.tsx components/admin/customers/CustomerSwitchOperationsCard.tsx components/admin/customers/MeteringBusinessView.tsx components/admin/customers/contracts/CustomerContractsCard.tsx components/admin/customers/document-card/DocumentHistoryList.tsx components/admin/customers/document-card/UploadForm.tsx components/admin/customers/document-card/types.ts components/admin/customers/switch-operations/helpers.ts components/admin/customers/switch-operations/types.ts components/admin/masterdata/CustomerSitesTable.tsx components/admin/masterdata/MeteringPointForm.tsx components/admin/masterdata/MeteringPointsTable.tsx components/admin/operations/CustomerSyncBoard.tsx lib/admin/accessModel.ts lib/admin/meteringBusinessData.ts lib/analytics/db.ts lib/api/publicRouteRegistry.ts lib/billing/frozenGroupInvoiceDocument.ts lib/billing/fullCreditProjection.ts lib/billing/invoiceReviewPrepare.ts lib/cis/bulkMeteringCoverage.ts lib/cis/db-data.ts lib/cis/db-outbound.ts lib/customer-notifications/notificationOrchestrator.ts lib/customer-numbers/customerNumbers.ts lib/customer-operations/automation.part-1.ts lib/customer-operations/automation.part-2.ts lib/customer-operations/customerActionRegistry.ts lib/customer-operations/customerCardAnchors.ts lib/customer-operations/customerCardTenantView.ts lib/customer-operations/customerCardWorkflow.ts lib/customer-operations/facilityLookupEdifactDispatch.ts lib/customer-operations/manualFacilityResponseParser.ts lib/customer-portal/apiData.ts lib/customer-portal/claim.ts lib/customer-portal/consumptionAccess.ts lib/customer-portal/consumptionRoutes.ts lib/customer-portal/db.ts lib/customer-portal/publicDto.ts lib/customer-portal/siteOverview.ts lib/customer-portal/status.ts lib/customer-portal/tenantSync.ts lib/customer-sites/addressIntake.ts lib/customers/customerCardSnapshot.ts lib/customers/getCustomerById.ts lib/customers/getCustomerForCompany.ts lib/customers/getCustomers.ts lib/customers/operationsSummaryRead.ts lib/customers/readinessScore.ts lib/customers/sitePoaReadiness.server.ts lib/ediel/flows/utiltsSupplierRequest.ts lib/ediel/inboundCases.ts lib/ediel/testing/invoiceTestCenterArchive.ts lib/facility/workQueue.ts lib/gdpr/erasure.ts lib/inbound-mail/manualInboundCorrelation.ts lib/inbound-mail/manualInboundIngestion.ts lib/inbound-mail/manualInboundRouting.ts lib/integrations/apiContractCompatibility.ts lib/onboarding/infoRequests.ts lib/operations/businessActions/actionPreflight.ts lib/operations/customerSync.ts lib/operations/db.part-2.ts lib/operations/integrityData.ts lib/operations/readiness.ts lib/operations/taskResolution.ts lib/operations/timeline.ts lib/ops/reconciliation.ts lib/opsMaster/readiness.ts lib/partner-api/canonical.ts lib/partner-api/core.ts lib/pricing/adminData.ts lib/rbac/catalog.ts lib/staff-api/customers.ts lib/tenant/usageStats.ts lib/website/customerApplicationProcess.ts scripts/auth0101-staff-site-save-native.test.ts scripts/billing-consolidated-invoice-native.test.ts scripts/billing-locked-estimate-reconciliation-native.test.ts scripts/check-api-documentation-version.cjs scripts/check-service-role-tenant-ratchet.cjs scripts/customer-archive-atomic-regression.sql scripts/customer-portal-live-test.sh scripts/e20-send-timeout-uncertain-native.test.ts scripts/ediel-at-z01-supplier-native.test.ts scripts/ediel-at-z02-supplier-native.test.ts scripts/ediel-at-z03h-z04h-supplier-native.test.ts scripts/ediel-at-z03l-z03lk-supplier-native.test.ts scripts/ediel-at-z05-supplier-native.test.ts scripts/ediel-at-z05h-z08h-supplier-native.test.ts scripts/ediel-at-z06f-supplier-acceptance-native.test.ts scripts/ediel-at-z06g-supplier-acceptance-native.test.ts scripts/ediel-at-z13v-z13vh-esco-native.test.ts scripts/ediel-at-z14n-esco-native.test.ts scripts/ediel-at-z14v-current-effects-native.test.ts scripts/ediel-at-z14vh-z15v-esco-native.test.ts scripts/ediel-at-z15c-z18v-esco-native.test.ts scripts/ediel-cancellation-public-acceptance-native.test.ts scripts/ediel-cancellation-public-birth-native.test.ts scripts/ediel-correction-context-native.test.ts scripts/ediel-esco-04-07-permission-sql-regression.mjs scripts/ediel-esco-08-09-shared-permission-sql-regression.mjs scripts/ediel-esco-z13-z14vh-sql-regression.mjs scripts/ediel-p-13-end-preserves-sql-regression.mjs scripts/ediel-partial-permission-source-sql-regression.mjs scripts/ediel-sc-016-approved-object-sql-regression.mjs scripts/ediel-sc-023-vh-history-sql-regression.mjs scripts/ediel-service-administration-sql-regression.mjs scripts/ediel-ui-consumer-inventory.cjs scripts/ediel-utilts-err-gateway-native.test.ts scripts/ediel-z05-public-birth-native.test.ts scripts/finalize-openapi-release.cjs scripts/gridex-aud-003-legacy-foundation.additions.json scripts/gridex-automation-idempotency-multisite-regression.cjs scripts/gridex-batch-6-api-client-regression.cjs scripts/gridex-customer-card-tenant-ux-regression.cjs scripts/gridex-customer-portal-multi-site-api-regression.cjs scripts/gridex-multi-site-billing-underlay-regression.cjs scripts/gridex-multi-site-customer-chain-regression.cjs scripts/gridex-papilite-centroid-regression.cjs scripts/gridex-partner-api-business-contract-regression.cjs scripts/gridex-real-customer-e2e.mjs scripts/gridex-supplier-ombud-business-automation-regression.cjs scripts/gridex/inspectCustomerFlow.ts scripts/gridex/repairMissingFacilityZ01Rows.ts scripts/helpers/ediel-h-native-source-inspection.ts scripts/helpers/ediel-z01-info-request-native-fixture.ts scripts/helpers/ediel-z01-proof-observations-native.ts scripts/helpers/ediel-z02-supplier-native-fixture.ts scripts/helpers/ediel-z02-supplier-native-observations.ts scripts/helpers/ediel-z03-native-supply-observation.ts scripts/helpers/ediel-z14v-current-native-fixture.ts scripts/mobile-android-emulator.py scripts/mobile-ops-customer-acceptance.mjs scripts/mobile-ops-fixtures.mjs scripts/ops-hardening-regression.cjs scripts/release-openapi-2026-12-01.1.cjs scripts/simulation/runtime/assigned_backend.py scripts/supabase-types-manifest.json | inga | behålls: har beroenden |
| `status_transition_rules` | r | 23 | inga | inga | 0  | 1 | inga | inga | behålls: har data |

`sites` behålls trots 0 rader: 15 funktioner har ordträffar på `sites`, troligen jsonb-nycklar. Det måste utredas innan den kan tas bort.

**DROP-utkastet är ersatt** (raderat) av migrationen `20261205120000_drop_dead_legacy_objects_p11.sql`, se avsnitt 3a.

### 3a. Borttagning: `20261205120000_drop_dead_legacy_objects_p11.sql` (godkänd 2026-12-04, backup tagen)
Ny read-only-kontroll i produktionen 2026-12-04 (bara SELECT/katalog):
- Rader: alla 9 tabeller 0. `pg_stat_user_tables` (statistik sedan serverstart 2026-10-20 23:01 UTC, ingen reset):
  `n_tup_ins/upd/del` = 0 och `idx_scan` = 0 för alla; enda `seq_scan` är bevisfrågan 2026-12-04 11:44.
- `pg_stat_statements` (reset 2026-10-20 23:01 UTC): bara `postgres` (bevisfrågorna), inga klientroller; vyerna har inga anrop.
- `pg_depend`: inga beroenden utanför mängden (bara egna constraints/index/triggrar/policyer och
  `gridex_db3_final_readiness_v` → de två gap-vyerna). Inga inkommande FK utifrån.
- Funktioner: ingen `prosrc` nämner något objekt som eget ord (`gridex_merge_customers_v1` träffar bara
  delsträngen i `customer_portal_api_access_logs`). `pg_cron` saknas; inga publikationer.
- Repo (`git grep -w` utanför migrationer/docs): bara migrationstext-kontroller i regressionsskript och historiska
  `artifacts/migration-inventory-*.json`, inga körningsanrop.

**Tas bort (30):** tabellerna `access_logs`, `billing_disputes`, `customer_external_auth_links`, `customer_notes`,
`data_quality_findings`, `document_parse_jobs`, `ediel_ai_list_jobs`, `ediel_file_exchange_runs`,
`platform_session_revocations` samt 21 vyer: `gridex_db3_final_readiness_v` (först), `billing_readiness_flags`,
`company_billing_volume_overview`, `customer_timeline_events`, `ediel_instruction_runtime_scope_v`,
`ediel_retry_candidates_v`, `gridex_batch7a_foundation_readiness_v`, `gridex_batch_2b_rls_status_v`,
`gridex_db3_rbac_snapshot_v`, `gridex_db3_tenant_data_gaps_v`, `gridex_db3_tenant_policy_gaps_v`,
`gridex_db4b_customer_registry_visibility_v`, `gridex_debug_batch2_tenant_policy_gaps_v`,
`gridex_debug_step1_2_schema_alignment_v`, `gridex_rbac_tenant_audit_summary`, `gridex_runtime_capabilities_v`,
`gridex_sensitive_action_audit_coverage_v`, `gridex_tenant_runtime_readiness`, `gridex_user_auth_integrity_v`,
`metering_billing_audit_overview`, `platform_grid_owner_readiness_v`. Klassificeringsraderna för de 9 tabellerna tas bort.

**Undantas:** `platform_tenant_governance_overview`: refereras som läskälla i E2E-tenantkontraktet
(`PROJECT_E2E_TENANTS.yaml`, `.agents/skills/gridex-tenant-e2e/SKILL.md`); ägaren beslutar separat. Alla objekt
markerade "behålls" ovan, de tio tabellerna i `20261204163000`, `masterdata_audit_log` och masterdata-triggrarna (P4).

Migrationen kontrollerar före varje DROP typ, ägare (`postgres`), exakt kolumnsignatur, 0 rader och att inga
beroenden/funktioner utanför mängden finns, annars `RAISE EXCEPTION` utan att något tas bort. `DROP … RESTRICT`,
ingen CASCADE, `lock_timeout` 5 s, egen transaktion; saknade objekt hoppas över (nyinstallation = no-op).
Test: `__tests__/p11-drop-dead-legacy-objects.test.ts` (PGlite).

### Checklista före DROP (ägaren kör återställningen i Supabase-dashboarden)
1. Ta en ny manuell backup, eller notera tidpunkten för PITR, precis före fönstret.
2. Återställ backupen till ett **separat** projekt (Restore to new project). Rör aldrig produktionen.
3. I återställningen:
   - räkna rader för de 31 objekten och jämför med avsnitt 3;
   - räkna `masterdata_audit_log` (≈57 300 2026-12-04);
   - kör `select count(*) from public.<objekt>` för ett urval av tabeller;
   - logga in i appen mot återställningen eller kör `npm run tenant:invariants` mot den.
4. Kör samma read-only-frågor i produktionen samma dag: rader, FK, `pg_depend`, `prosrc` och `pg_stat_statements` med klientroller. Avbryt om något har ändrats.
5. Kör utkastet i återställningen först, inom en transaktion. Den ska gå igenom utan fel.
6. Flytta utkastet till `supabase/migrations/` med ny version. GEN-ägaren registrerar checksumman. Normal leverans och två oberoende granskare.
7. Spara återställningens projekt-id, backuptiden och resultaten från steg 3 till 5 som bevis.

## 4. masterdata_audit_log: skrivskyddad historik
**Fynd (bekräftat, hög allvarlighet).** Policyn `masterdata_audit_log_read` släpper in `authenticated` med `masterdata.audit.read` eller `masterdata.write`. `gridex_has_permission` räknar behörigheter över alla bolag, och loggen saknar `company_id`.
- 2026-12-04 hade 8 användare behörigheten.
- 7 av dem har bara bolagsbundna roller: 3 `company_admin` i 2 bolag, `owner` och `operations_manager`.
- De kan läsa `to_jsonb` av andra bolags anläggningar, mätpunkter och interna kundanteckningar via PostgREST.

**Migration `20261204163100_masterdata_audit_log_read_only_history.sql`.** Den förändrar produktionen och kräver godkänd apply.
- `REVOKE ALL` från PUBLIC, `anon`, `authenticated` och `service_role`.
- `GRANT SELECT` till `service_role`.
- Policyn ersätts med `masterdata_audit_log_platform_admin_read`, som bara släpper in plattformsadmin. Den får ingen grant och är försvar på djupet.
- Triggrarna rörs inte. `log_masterdata_change()` är SECURITY DEFINER och ägs av tabellägaren, så den skriver vidare. Migrationen avbryter om så inte är fallet, eller om någon annan INVOKER-funktion skriver loggen.
- Vid nyinstallation är migrationen en no-op.

**Gapanalys: vad P4 (`gridex_audit_critical_row_change` → `audit_logs`) inte fångar i dag**

| källa | loggas av masterdata-triggern | P4 i produktionen | gap |
|---|---|---|---|
| `grid_owners` (218 rader, alla `company_id IS NULL`, alltså gemensam masterdata) | I/U/D. Ett dagligt jobb ger ≈370 uppdateringar per dag (185 nätägare × 2) utan aktör. Kodvägar: `lib/actor-registry/gridOwnerSupabasePort.ts`, `app/admin/ediel/actors/actions.ts`, `app/admin/ediel/routes/actions.ts`, `lib/ediel/certificates/actorCertificateRefresh.ts`, `lib/ediel/portalTestCustomer.ts`. DB-funktioner: `gridex_recalculate_actor_readiness`, `gridex_complete_grid_owner_readiness`, `gridex_backfill_grid_owner_verification`, `gridex_confirm_*_subaddress*` | **ingen trigger** | Hela tabellen saknas. P4 kan inte heller uttrycka "påverkar flera eller inga bolag": `audit_logs.company_id` blir NULL, utan lista över berörda bolag och utan beslutad läsroll för NULL-händelser. Volymen kräver dessutom ett beslut om jobbändringar som bara rör tidsstämplar |
| `customer_internal_notes` | I/U/D | **ingen trigger** | Tabellen saknas |
| `customer_sites` | I/U/D (bl.a. 45 delete och 691 update utan aktör) | `gridex_audit_customer_sites` I/U/D | Aktören tas ur radens `updated_by`/`created_by` i stället för sessionen, vilket kan ge en gammal aktör vid jobbuppdateringar. `gridex_delete_test_customer_v1` och `gridex_commit_customer_site_address` täcks via trigger |
| `metering_points` | I/U/D | `gridex_audit_metering_points` I/U/D | samma aktörsavvikelse |
| alla | — | — | TRUNCATE, `session_replication_role = replica` (import och återställning) och massladdning utan triggrar fångas av ingen av dem. P4-funktionen och dess 38 triggrar finns inte i migrationskedjan (P4 öppen), så nyinstallation och tester saknar helt revision |

Slutsats: de gamla triggrarna får inte stängas av förrän fyra saker är på plats:
1. P4 täcker `grid_owners` och `customer_internal_notes`.
2. Händelser i gemensam masterdata har en representation för flera eller inga bolag, med en beslutad läsroll.
3. Aktören tas från sessionen eller jobbets identitet.
4. P4 finns i kedjan.

Den historiska loggen bevaras och gallras enligt reglerna för de loggade uppgifterna. Gallringsjobb kör som ägarrollen.

## 5. Verifiering
- `__tests__/p11-active-legacy-tables-and-masterdata-history-sql.test.ts` (PGlite, 10 tester):
  - nyinstallation och idempotens;
  - produktionsformad no-op;
  - drift, ACL och främmande trigger avbryter;
  - förkontroll;
  - constraints, RLS och trunkeringsskydd;
  - masterdata före och efter (läsning mellan bolag stängd, triggern skriver vidare);
  - INVOKER-skydd.
- Ren återställning från `supabase/schema.sql` på `supabase/postgres:17.6.1.084`:
  - båda migrationerna går igenom, och en andra körning ger identisk katalog (md5 över relationer, ACL, policyer, triggrar och klassificering);
  - `tenant:invariants` har inga brott för de nya tabellerna.
- Read-only i produktionen: alla 10 fingeravtryck matchar.
