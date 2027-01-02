#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')

function read(rel) {
  const file = path.join(root, rel)
  if (!fs.existsSync(file)) throw new Error(`Required production source is missing: ${rel}`)
  return fs.readFileSync(file, 'utf8')
}

function requireAll(sourceName, source, invariants) {
  const failures = []
  for (const [label, needle] of invariants) {
    if (!source.includes(needle)) failures.push(`${sourceName}: ${label} (${JSON.stringify(needle)})`)
  }
  return failures
}

const companyActions = read('app/admin/companies/actions.ts')
const invitationFlow = read('lib/auth/companyInvitationFlow.ts')
const lifecycle = read('lib/tenant/lifecycle.ts')
// Stängningen av ett testbolag sker i databasen. Schemafilen visar den gällande funktionen.
const closeTestCompany = read('supabase/schema.sql')
  .match(/^CREATE (?:OR REPLACE )?FUNCTION public\.gridex_close_marked_test_company_v1\([\s\S]*?^(?:END )?\$\$;$/m)?.[0] ?? ''
const websiteApplicationRoute = read('app/api/v1/website/customer-applications/route.ts')

const failures = [
  ...requireAll('company actions', companyActions, [
    ['tenant provisioning must use the canonical RPC', "rpc('canonical_provision_company'"],
    ['tenant lifecycle must use the canonical transition RPC', "rpc('canonical_transition_tenant_lifecycle'"],
    ['company creation must seed email configuration', 'seedDefaultCompanyEmailConfiguration'],
    ['company creation must seed onboarding readiness tasks', 'seedCompanyOnboardingTasks'],
    ['company invitations must use the shared invitation flow', 'provisionCompanyInvitation'],
    ['test deletion must inspect delete blockers', 'getCompanyDeleteBlockers'],
    ['test deletion must use the guarded database function', "await closeTestCompany('gridex_close_marked_test_company_v1'"],
    ['test deletion must explicitly preserve history', 'hardDeletePerformed: false'],
  ]),
  ...requireAll('test company closure', closeTestCompany, [
    ['test deletion must use a terminal tombstone', "FOREACH target IN ARRAY ARRAY['pending_deletion','deleted_test_only'] LOOP"],
    ['the tombstone must use the canonical transition', 'public.canonical_transition_tenant_lifecycle(p_company_id,target,'],
    ['a refused tombstone must stop the whole closure', "IF company.status IS DISTINCT FROM target THEN RAISE EXCEPTION 'test_company_transition_blocked'"],
    ['test deletion must refuse a company with history', 'PERFORM gridex_ediel_readiness.assert_empty_test_company_v1(p_company_id);'],
  ]),
  ...(/\bdelete\s+from\b/i.test(closeTestCompany) ? ['test company closure: rows must never be deleted'] : []),
  ...requireAll('invitation flow', invitationFlow, [
    ['invitation creation must use the canonical RPC', "rpc('canonical_create_tenant_invitation'"],
    ['invitation acceptance must use the shared access grant path', 'acceptCompanyInvitationAccess'],
    ['acceptance must be idempotent', 'tenant-invitation-accept:'],
    ['provider delivery must be separated from the durable intent', 'leased provisioning worker'],
    ['the logged-in identity must match the invitation e-mail', 'Den inloggade användaren matchar inte inbjudans e-postadress.'],
  ]),
  ...requireAll('tenant lifecycle', lifecycle, [
    ['paused tenants must not be writable', "return status === 'active' || status === 'onboarding'"],
    ['paused must remain visible for history/read access', "status === 'paused'"],
    ['closed must be terminal', 'closed: []'],
    ['deleted_test_only must be terminal', 'deleted_test_only: []'],
    ['pause semantics must stop API/webhooks/sales/automation/outbound', 'API, webhooks, försäljning, automation och outbound stoppas'],
  ]),
  ...requireAll('website customer application API', websiteApplicationRoute, [
    ['website writes must require the website_applications.write scope', "['website_applications.write']"],
    ['website intake must enforce tenant readiness', 'loadTenantWebsiteFlowReadiness'],
    ['payload must be bound to authenticated tenant context', 'bindPayloadToTenant'],
    ['website intake must support idempotency keys', "request.headers.get('idempotency-key')"],
    ['website intake must schedule usage telemetry off the response-critical path', 'scheduleUsageEvent'],
  ]),
]

if (failures.length > 0) {
  console.error('Gridex tenant platform static source checks failed:')
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}

console.log('Gridex tenant platform static source checks passed.')
console.log('Checked source patterns for provisioning, invitations, tenant lifecycle, website intake and idempotency.')
console.log('Tenant pause behavior requires the separate database-backed staging result.')
