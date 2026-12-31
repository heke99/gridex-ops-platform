#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs')
const path = require('node:path')

const root = process.cwd()
const failures = []

function read(rel) {
  const full = path.join(root, rel)
  if (!fs.existsSync(full)) {
    failures.push(`${rel} saknas`)
    return ''
  }
  return fs.readFileSync(full, 'utf8')
}

function assertContains(rel, needle, message) {
  const text = read(rel)
  if (!text.includes(needle)) failures.push(message || `${rel} saknar ${needle}`)
}

function assertNotContains(rel, needle, message) {
  const text = read(rel)
  if (text.includes(needle)) failures.push(message || `${rel} innehåller förbjudet ${needle}`)
}

function assertAny(rel, needles, message) {
  const text = read(rel)
  if (!needles.some((needle) => text.includes(needle))) failures.push(message || `${rel} saknar något av ${needles.join(', ')}`)
}

// Check the active SQL function in the schema export, not unrelated functions
// or an earlier migration that may have been superseded.
const schema = read('supabase/schema.sql')
function assertRpc(name, needles) {
  const start = schema.indexOf(`\nCREATE FUNCTION public.${name}(`)
  const end = schema.indexOf('\n--\n-- Name:', start)
  if (start < 0 || end < 0) {
    failures.push(`Kunde inte läsa public.${name} i schemaexporten`)
    return
  }
  const sql = schema.slice(start, end).replace(/--[^\n]*/g, '').replace(/\s+/g, ' ')
  for (const needle of needles) {
    if (!sql.includes(needle)) failures.push(`public.${name} saknar ${needle}`)
  }
}

// Punkt 1: RBAC-scriptet ska granska service-client ytor utan att använda den
// gamla support-koden som service-client workaround.
assertContains('scripts/security-audit-rbac.mjs', 'app/admin/ediel/actors/actions.ts', 'RBAC-listan ska omfatta aktörsactions med service-client')
assertContains('scripts/security-audit-rbac.mjs', 'app/admin/website-applications/actions.ts', 'RBAC-listan ska omfatta website applications actions')
assertContains('scripts/security-audit-rbac.mjs', 'app/admin/webhooks/actions.ts', 'RBAC-listan ska omfatta webhook actions')
assertNotContains('scripts/security-audit-rbac.mjs', 'app/admin/customer-cases/actions.ts', 'Support-actions ska använda ordinarie tenant/RBAC-väg, inte service-client review-listan')
assertNotContains('scripts/security-audit-rbac.mjs', 'app/admin/customer-cases/page.tsx', 'Support-sidan ska använda ordinarie tenant/RBAC-väg, inte service-client review-listan')

// Punkt 2, superseded by Operations Autopilot Phase 5: support is now part of
// the canonical OPS architecture, but must reuse customer_cases, tenant scope
// and the already-published customer-event API instead of parallel support truth.
assertContains('app/admin/customer-cases/actions.ts', "requireAdminActionAccess(['cases.write'])", 'Support-actions ska vara RBAC-skyddade')
assertContains('app/admin/customer-cases/actions.ts', 'createTenantSupportCase', 'Support-actions ska använda canonical support service')
assertNotContains('app/admin/customer-cases/actions.ts', 'OPS hanterar inte supportflöden', 'Legacy support blocker ska vara borttagen')
assertNotContains('app/admin/customer-cases/page.tsx', "redirect('/admin/operations/tasks')", 'Support ska ha egen tenant-isolerad vy i befintliga OPS')
assertContains('app/api/v1/events/route.ts', 'createSupportCaseFromCustomerEvent', 'Publicerat event-API ska kunna projektera supportevent')
assertContains('app/api/v1/website/customer-events/route.ts', 'createSupportCaseFromCustomerEvent', 'Website event-API ska kunna projektera supportevent')
assertNotContains('app/api/v1/events/route.ts', 'support_out_of_scope', 'Supportevent ska inte längre blockeras av legacy policy')
assertContains('lib/customer-cases/support.ts', "from('customer_cases')", 'Support ska återanvända customer_cases')
assertNotContains('lib/customer-cases/support.ts', "from('support_cases')", 'Parallell supporttabell är förbjuden')

// Punkt 3–4: audit och usage för kundintag/website applications.
assertContains('app/admin/website-applications/actions.ts', 'logAdminActionAndUsage', 'Website applications actions ska logga audit/usage')
assertContains('app/admin/website-applications/actions.ts', 'contract.created', 'Nya avtal från ansökan ska skapa usage-event')
assertContains('app/admin/website-applications/actions.ts', "rpc('gridex_record_website_facility_request_v1', {", 'Anläggningsbegäran ska registreras atomiskt')
assertContains('app/admin/website-applications/actions.ts', 'effect.data !== request.requestId', 'Kontrollera kvittot mot anläggningsbegäran')
assertRpc('gridex_record_website_facility_request_v1', [
  "action_key constant text := 'facility_data_requested'",
  'INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)',
  'VALUES(p_company_id,p_actor_user_id,entity_kind,request.id::text,action_key,effect_metadata)',
  'IF NOT EXISTS(SELECT FROM public.platform_usage_events u WHERE u.company_id=p_company_id',
  'INSERT INTO public.platform_usage_events(company_id,actor_user_id,customer_id,entity_type,entity_id, event_key',
  'application.customer_id,entity_kind,request.id::text, action_key,action_label,action_source',
])
assertContains('app/admin/website-applications/actions.ts', 'facility_data_received', 'Mottagna anläggningsuppgifter ska audit-loggas')
assertContains('lib/audit/actionLogger.ts', 'platform_usage_events', 'Usage-events ska lagras i platform_usage_events')

// Punkt 5–6: import-preview/approve och nätägarverifiering.
assertContains('app/admin/ediel/actors/actions.ts', 'buildActorImportPreview', 'Aktörsimport ska ha preview/diff innan import')
assertContains('app/admin/ediel/actors/actions.ts', 'actor_import.previewed', 'Förhandsgranskning ska audit-/usage-loggas')
assertContains('app/admin/ediel/actors/actions.ts', "confirmApply !== 'IMPORTERA'", 'Import till masterdata ska kräva explicit bekräftelse')
assertContains('app/admin/ediel/actors/actions.ts', 'protectedManualFields', 'Import ska dokumentera skyddade manuella fält')
assertContains('app/admin/ediel/actors/actions.ts', 'await applyActorRegistryRecords(')
assertContains('lib/actor-registry/importActorRegistry.ts', "rpc('ediel_apply_actor_registry_v1'")
assertRpc('ediel_apply_actor_registry_v1', [
  'INSERT INTO public.platform_actor_routes(',
  'is_verified,status,source,auto_send_allowed,metadata)',
  "false,CASE WHEN market='GAS' THEN 'blocked' ELSE 'needs_review' END,'xml_import',false,",
  "auto_send_allowed=false,is_verified=false,status='needs_review',metadata=metadata",
  "IF market='GAS' THEN UPDATE public.platform_actor_routes SET status='blocked',is_verified=false,auto_send_allowed=false",
])
assertContains('app/admin/ediel/actors/actions.ts', 'await verifyElRegistryActor(')
assertContains('lib/actor-registry/registryMarketSource.ts', "rpc('ediel_verify_registry_el_actor_v1'")
assertRpc('ediel_verify_registry_el_actor_v1', ["SET status='active',is_verified=true,auto_send_allowed=false"])
assertContains('app/admin/ediel/actors/actions.ts', "rpc('ediel_verify_registry_grid_owner_v1'")
assertRpc('ediel_verify_registry_grid_owner_v1', [
  "NOT r.auto_send_allowed OR (r.is_verified AND a.match_status='verified')",
  'IF r.auto_send_allowed THEN retained:=array_append(retained,r.id)',
  'PERFORM public.ediel_verify_registry_el_actor_v1(p_actor_user_id,a.id,id) FROM unnest(routes) id WHERE NOT id=ANY(retained)',
])
assertContains('app/admin/ediel/actors/actions.ts', 'grid_owner_verified', 'Verifierad nätägare ska skapa usage-event')
assertContains('app/admin/ediel/actors/page.tsx', 'Förhandsgranska diff', 'Aktörsregister UI ska erbjuda förhandsgranskning')
assertContains('app/admin/ediel/actors/page.tsx', 'Godkänn och importera', 'Aktörsregister UI ska ha separat godkännande/import')
assertContains('app/admin/ediel/actors/page.tsx', 'platform_actor_import_runs', 'Aktörsregister UI ska visa importkörningar/förhandsgranskningar')

// Punkt 7–8: kundintag/kundkort måste ha begriplig status, arkivering och säkra farliga actions.
const profile = 'app/admin/customers/[id]/profile-actions'
const lifecycle = profile + '.part-1.ts'
const archive = profile + '.part-2.ts'
assertContains(profile + '.ts', 'return implementation1.closeCustomerLifecycleAction(...args)')
assertContains(profile + '.ts', 'return implementation2.archiveCustomerAction(...args)')
assertContains(profile + '.ts', 'return implementation2.deleteCustomerForRecreateAction(...args)')
assertContains(archive, 'confirmText !== "ARKIVERA"', 'Arkivering ska kräva bekräftelsetext')
assertContains(archive, 'confirmText !== "RADERA"', 'Testkundsradering ska kräva bekräftelsetext')
assertContains(archive, 'await requirePlatformAdminActionAccess()')
assertContains(archive, 'eventKey: "customer.archived"', 'Arkivering ska usage-loggas')
assertContains(archive, 'eventKey: "customer.deleted_test"', 'Testkundsradering ska usage-loggas')
const cancelSwitch = [
  "update public.supplier_switch_requests set status = 'failed'",
  "where company_id = p_company_id and customer_id = p_customer_id and status in ('draft', 'queued', 'submitted'",
  'perform public.gridex_open_confirmed_switch_case_v1(p_company_id, p_customer_id, p_actor_user_id, v_kept)',
  "'failed_switch_request_ids', to_jsonb(v_switch_ids)",
]
for (const part of [lifecycle, archive]) {
  assertContains(part, 'eventKey: "switch.cancelled"', 'Stoppat leverantörsbyte ska usage-loggas')
}
assertContains(lifecycle, 'rpc("gridex_close_customer_lifecycle_v1"')
assertRpc('gridex_close_customer_lifecycle_v1', cancelSwitch)
assertContains(archive, 'rpc("gridex_archive_customer_v1"')
assertRpc('gridex_archive_customer_v1', [
  ...cancelSwitch,
  "and not (status in ('cancellation_requested', 'cancellation_sent') and confirmed_start_date is not null)",
  'insert into public.audit_logs (',
  "p_actor_user_id, p_company_id, 'customer', p_customer_id::text, 'customer.archived'",
])
assertContains(archive, 'rpc("gridex_delete_test_customer_v1"')
assertRpc('gridex_delete_test_customer_v1', [
  'customer_delete_requires_test_data', 'customer_delete_protected_history',
  'insert into public.audit_logs (',
  "p_actor_user_id, p_company_id, 'customer', p_customer_id::text, 'customer.deleted_test'",
])
assertContains('lib/customers/statusLabels.ts', 'Anläggningsuppgifter saknas', 'Råstatus needs_facility_data ska vara kundvänlig')
assertContains('lib/customers/statusLabels.ts', 'Uppgifter begärda från nätägare', 'Råstatus facility_data_requested ska vara kundvänlig')
assertContains('components/admin/customers/CustomerIntakeForm.tsx', 'Nästa steg', 'Kundintag ska visa nästa åtgärd')
assertAny('app/admin/customers/intake/page.tsx', ['Föreslagen nätägare', 'Verifierad nätägare', 'Nätägare'], 'Kundintag ska visa nätägare på begripligt sätt')

assertContains('supabase/migrations/20260612193000_ops_j_to_n_governance_audit_cleanup_docs_v2.sql', 'create table if not exists public.platform_usage_events', 'Usage-events tabellen ska finnas i migration')
assertContains('supabase/migrations/20260612170000_ops_multitenant_website_contracts_events.sql', 'public_contract_offers', 'Website/publicerade avtal ska finnas per tenant')
assertContains('supabase/migrations/20260612183000_ops_e_f_facility_work_queue_customer_cards.sql', 'facility_data_requested', 'Facility/kundintag migration ska stödja begärda anläggningsuppgifter')
assertContains('supabase/migrations/20260612160000_ops_points_1_to_8_hardening.sql', 'gridex_tenant_usage_monthly_v', 'Slutbatchen ska lägga till usage månads-vy')
assertContains('supabase/migrations/20260612160000_ops_points_1_to_8_hardening.sql', 'gridex_actor_import_preview_v', 'Slutbatchen ska lägga till import-preview view')
assertContains('supabase/migrations/20260612160000_ops_points_1_to_8_hardening.sql', 'support.case_message', 'Historisk neutralisering av legacy support-template ska finnas migrationsmässigt')

if (failures.length) {
  console.error('OPS points 1–8 regression failed:')
  failures.forEach((failure) => console.error(`- ${failure}`))
  process.exit(1)
}

console.log('OPS points 1–8 regression passed.')
