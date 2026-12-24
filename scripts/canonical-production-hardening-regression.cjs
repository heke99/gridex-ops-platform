/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs')
const path = require('node:path')
const { readSourceFamily } = require('./lib/read-source-family.cjs')

const root = path.resolve(__dirname, '..')
const failures = []
const read = (relative) => readSourceFamily(root, relative)
const exists = (relative) => fs.existsSync(path.join(root, relative))
const assert = (condition, message) => { if (!condition) failures.push(message) }

const actionAccess = read('lib/ediel/actionAccess.ts')
assert(actionAccess.includes("read: 'communication.read'"), 'Ediel read permission must be explicit')
for (const permission of [
  'ediel_testing.write',
  'ediel.send',
  'ediel_testing.attest',
  'ediel.production.activate',
  'ediel.production.pause',
  'ediel.profile.write',
]) assert(actionAccess.includes(permission), `Dedicated permission ${permission} is missing`)

const permissionServer = read('lib/auth/requirePermissionServer.ts')
assert(permissionServer.includes('export async function requireAllPermissionsServer'), 'requireAllPermissionsServer is missing')

const mutatingActionFiles = [
  'app/admin/ediel/actions.ts',
  'app/admin/ediel/agt/actions.ts',
  'app/admin/ediel/system-tests/actions.ts',
  'app/admin/ediel/portal-feedback/actions.ts',
  'app/admin/ediel/outbox/actions.ts',
  'app/admin/platform/actor-testing/actions.ts',
]
for (const relative of mutatingActionFiles) {
  const source = read(relative)
  assert(!/require(?:AnyPermissionServer|AdminActionAccess)\s*\(\s*\[[\s\S]{0,250}communication\.write[\s\S]{0,250}communication\.read/.test(source), `${relative} still offers read as an alternative to write`)
  assert(!/require(?:AnyPermissionServer|AdminActionAccess)\s*\(\s*\[[\s\S]{0,250}communication\.read[\s\S]{0,250}communication\.write/.test(source), `${relative} still offers read as an alternative to write`)
  assert(!/\.catch\(\(\)\s*=>\s*(?:null|undefined)\)/.test(source), `${relative} still swallows a critical write failure`)
}

const actorActions = read('app/admin/platform/actor-testing/actions.ts')
assert(actorActions.includes("rpc('canonical_transition_ediel_production'"), 'Production actions must delegate to canonical_transition_ediel_production')
assert(actorActions.includes("rpc('canonical_save_ediel_actor_profile'"), 'Profile writes must delegate to canonical_save_ediel_actor_profile')
assert(!actorActions.includes('ignorePaused'), 'ignorePaused bypass must not exist')
assert(!/from\(["']companies["']\)[\s\S]{0,300}\.update\([\s\S]{0,300}(?:production_status|ediel_production_status|live_ediel_enabled|ediel_production_enabled)/.test(actorActions), 'Actor testing actions write production state directly to companies')
assert(!/status\s*:\s*["']passed["']/.test(actorActions), 'Actor testing action can still set passed directly')
assert(actorActions.includes("rpc('canonical_request_actor_test_attestation'"), 'Manual verification requests must use the canonical attestation RPC')
assert(actorActions.includes("rpc('canonical_approve_actor_test_attestation'"), 'Manual verification approvals must use the canonical attestation RPC')
// 1.16e: drift och återuppta görs bara i approval-actions.ts, genom en databasfunktion. Paus binder inte läget till en kontroll.
const approvalActions = read('app/admin/platform/go-live/approval-actions.ts')
assert(/function prepareProductionAction[\s\S]{0,1500}configurationSnapshotId: readiness\.configurationSnapshot\.id/.test(actorActions), 'Production transitions must carry the current configuration snapshot')
assert(!/targetState: 'live'/.test(actorActions), 'Only approval-actions.ts may set a company live')
assert((approvalActions.match(/configurationSnapshotId: readiness\.configurationSnapshot\.id/g) ?? []).length === (approvalActions.match(/await activateCompanyProduction\(/g) ?? []).length && approvalActions.includes('await activateCompanyProduction('), 'Activation must carry the current configuration snapshot')
assert(!actorActions.includes("action: 'SUPERADMIN_COMPANY_REACTIVATED'"), 'Actor testing must not reuse tenant-reactivation audit events')
assert(!actorActions.includes("action: 'SUPERADMIN_COMPANY_PAUSED'"), 'Actor testing must not reuse tenant-pause audit events')

const db = read('lib/ediel/db.ts')
assert(db.includes("rpc('canonical_capture_ediel_configuration_snapshot'"), 'Test-run creation must capture a configuration snapshot')
assert(db.includes("String(message.environment ?? '').toLowerCase() !== 'test'"), 'Message attachment must reject non-test environments')
assert(db.includes('Number(message.test_flag ?? 0) !== 1'), 'Message attachment must require test_flag=1')
assert(db.includes('message_predates_test_run'), 'Message attachment must reject evidence created before run start')
assert(db.includes('manual_pass_forbidden_use_machine_evidence_rpc'), 'Direct manual passed status must be forbidden')

const evidence = read('lib/ediel/actorTestingEngine.ts')
const sentFunction = /function isSentLike[\s\S]*?\n}/.exec(evidence)?.[0] ?? ''
for (const status of ['provider_accepted', 'sent', 'delivered', 'acknowledged']) assert(sentFunction.includes(status), `Strict sent evidence is missing ${status}`)
for (const forbidden of ['prepared', 'queued', 'validated']) assert(!sentFunction.includes(forbidden), `isSentLike still accepts ${forbidden}`)
assert(evidence.includes("rpc('canonical_record_actor_test_evidence'"), 'Passed evidence must be committed through canonical_record_actor_test_evidence')
assert(evidence.includes("message.environment !== 'test' || message.test_flag !== 1"), 'Evidence engine must reject production/non-test messages')
assert(!evidence.includes('.catch(() => null)'), 'Evidence engine must not swallow critical failures')
assert(!evidence.includes('.catch(() => undefined)'), 'Evidence engine must not swallow critical failures')

const importActions = read('app/admin/ediel/actions.ts')
assert(importActions.includes('if (mode === "tgt")'), 'Import path lacks explicit TGT branch')
assert(importActions.includes('if (mode === "agt")'), 'Import path lacks explicit AGT branch')
const importSection = importActions.slice(importActions.indexOf('if (mode === "tgt")'), importActions.indexOf('revalidateEdiel', importActions.indexOf('if (mode === "tgt")')))
assert(!/mode === "production"[\s\S]{0,800}attach/.test(importSection), 'Production import can still attach test evidence')

const operationPolicy = read('lib/tenant/operationPolicy.ts')
assert(operationPolicy.includes("rpc('canonical_tenant_operation_decision'"), 'Runtime tenant operation policy RPC is not used')
for (const relative of [
  'lib/ediel/outbox/claimOutboxItems.ts',
  'lib/ediel/outbox/sendOutboxItem.ts',
  'lib/email/emailOutbox.ts',
  'lib/integrations/webhooks.ts',
]) {
  const source = read(relative)
  assert(source.includes('getTenantOperationDecision') || source.includes('requireTenantOperationAllowed'), `${relative} lacks tenant operation guard`)
  assert(source.includes('blocked_tenant_state'), `${relative} does not preserve blocked tenant jobs`)
}

const requiredMigrations = [
  'supabase/migrations/20260802010000_canonical_tenant_operation_policy_lifecycle.sql',
  'supabase/migrations/20260802011000_canonical_ediel_production_state.sql',
  'supabase/migrations/20260802012000_ediel_configuration_snapshots.sql',
  'supabase/migrations/20260802013000_ediel_test_evidence_v2.sql',
  'supabase/migrations/20260802014000_canonical_provisioning_access.sql',
  'supabase/migrations/20260802015000_canonical_backfill_constraints.sql',
  'supabase/migrations/20260802160000_website_application_committed_canonical_event.sql',
  'supabase/migrations/20260802170000_canonical_security_convergence.sql',
  'supabase/migrations/20260802180000_canonical_provisioning_privilege_convergence.sql',
]
for (const relative of requiredMigrations) assert(exists(relative), `Forward-only migration is missing: ${relative}`)

const lifecycleMigration = read(requiredMigrations[0])
assert(lifecycleMigration.includes('canonical_tenant_operation_decision'), 'Canonical operation decision function is missing')
assert(lifecycleMigration.includes('canonical_transition_tenant_lifecycle'), 'Canonical lifecycle transition function is missing')
assert(lifecycleMigration.includes('for update'), 'Lifecycle transition must lock state')
assert(lifecycleMigration.includes('canonical_domain_events'), 'Lifecycle transition must write domain events')

const productionMigration = read(requiredMigrations[1])
assert(productionMigration.includes('ediel_production_state'), 'Canonical Ediel production state table is missing')
assert(productionMigration.includes('canonical_transition_ediel_production'), 'Canonical Ediel production transition is missing')
assert(productionMigration.includes("v_company.status<>'active'"), 'Production live/prepared must require active tenant')

const snapshotMigration = read(requiredMigrations[2])
assert(snapshotMigration.includes('ediel_configuration_snapshots'), 'Configuration snapshot table is missing')
assert(snapshotMigration.includes('configuration_hash'), 'Configuration snapshot hash is missing')
assert(snapshotMigration.includes('is_stale'), 'Snapshot invalidation fields are missing')
assert(snapshotMigration.includes("extensions.digest(convert_to(v_payload::text,'utf8'),'sha256'::text)"), 'Configuration snapshot hash must resolve pgcrypto explicitly')
for (const required of ['active_test_configurations', 'active_rule_versions', 'canonical-evidence-v2']) {
  assert(snapshotMigration.includes(required), `Configuration snapshot payload is missing ${required}`)
}

const evidenceMigration = read(requiredMigrations[3])
for (const required of [
  'actor_test_attempts',
  'actor_test_manual_attestations',
  'canonical_record_actor_test_evidence',
  'canonical_request_actor_test_attestation',
  'canonical_approve_actor_test_attestation',
  'actor_test_attempt_evidence_company_attempt_fk',
  'actor_test_manual_attestations_company_attempt_fk',
  'ediel_test_run_messages_company_run_fk_v2',
  'ediel_test_run_messages_company_message_fk_v2',
  'terminal_actor_test_attempts_are_immutable',
  'guard_ediel_test_run_message_evidence',
  'production_message_cannot_be_test_evidence',
  'passed_requires_matching_canonical_machine_evidence',
  'server_derived',
  "'source_message'",
  "'positive_contrl'",
  "'negative_aperak'",
  "'final_portal_aperak'",
]) assert(evidenceMigration.includes(required), `Evidence migration is missing ${required}`)
assert(evidenceMigration.includes("if tg_op='DELETE' then"), 'Immutable attempt trigger must return OLD for allowed deletes')
assert(!evidenceMigration.includes("p_command->'message_ids'"), 'Evidence RPC still trusts client-supplied message IDs')
assert(!evidenceMigration.includes("p_command->'evidence'"), 'Evidence RPC still trusts client-supplied evidence JSON')
assert(!evidenceMigration.includes("set_config('gridex.machine_evidence_rpc'"), 'Machine pass guard still depends on a GUC flag')
assert(!evidenceMigration.includes("set_config('gridex.manual_attestation_rpc'"), 'Manual attestation guard still depends on a GUC flag')
assert((evidenceMigration.match(/extensions\.digest\(/g) ?? []).length === 3, 'Evidence migration must schema-qualify every pgcrypto digest call')

const websiteCommitMigration = read(requiredMigrations[6])
assert(websiteCommitMigration.includes('WEBSITE_APPLICATION_COMMITTED'), 'Canonical website application commit event is missing')
assert(websiteCommitMigration.includes('customer_application_workflow_committed_canonical_v1'), 'Website commit event is not transactionally projected from the workflow commit')
assert(websiteCommitMigration.includes('canonical_event_outbox'), 'Website commit event does not reach the canonical outbox')

const convergenceMigration = read(requiredMigrations[7])
for (const required of [
  'request_hash',
  'idempotency_key_payload_mismatch',
  'canonical_actor_is_authorized',
  'canonical_company_readiness',
  'canonical_ediel_profile_identities',
  'canonical_readiness_shadow_comparisons',
  'last_functioning_owner_cannot_be_removed_or_downgraded',
  'canonical_transition_tenant_lifecycle_v1_unchecked',
  'canonical_transition_ediel_production_v1_unchecked',
  'canonical_save_ediel_actor_profile_v1_unchecked',
]) assert(convergenceMigration.includes(required), `Security convergence migration is missing ${required}`)
assert(convergenceMigration.includes("ur.company_id is null"), 'Platform-admin resolution must reject tenant-bound global roles')
assert(convergenceMigration.includes("p_target_state in ('prepared', 'live')"), 'Canonical readiness must gate prepared and live transitions')
assert(convergenceMigration.includes('primary key (company_id, environment, actor_role)'), 'Canonical Ediel profile identity must be role-qualified')
assert(convergenceMigration.includes('on conflict (company_id, environment, actor_role)'), 'Canonical Ediel profile upsert must be role-qualified')
assert(convergenceMigration.includes('min(id::text)::uuid'), 'UUID profile selection must use a PostgreSQL-supported deterministic aggregate')
assert(!convergenceMigration.includes('min(id)'), 'Migration must not call unsupported min(uuid)')
assert(convergenceMigration.includes("lower(coalesce(role, actor_role)) = v_actor_role"), 'Canonical Ediel profile mutation must not deactivate another actor role')
assert(!convergenceMigration.includes('primary key (company_id, environment),'), 'Environment-only profile identity incorrectly collapses supplier and ESCO roles')
assert(!convergenceMigration.includes('drop policy if exists %I'), 'Security convergence must not blindly drop policies')
assert((convergenceMigration.match(/extensions\.digest\(/g) ?? []).length === 3, 'Security convergence must schema-qualify every pgcrypto digest call')

const privilegeConvergenceMigration = read(requiredMigrations[8])
assert(
  privilegeConvergenceMigration.includes('revoke insert, update, delete, truncate, references, trigger'),
  'Provisioning privilege convergence must revoke authenticated mutation privileges',
)
assert(
  privilegeConvergenceMigration.includes('grant select'),
  'Provisioning privilege convergence must preserve authenticated SELECT',
)
assert(
  privilegeConvergenceMigration.includes("privilege_type <> 'SELECT'"),
  'Provisioning privilege convergence must fail closed on unexpected grants',
)

const companyActions = read('app/admin/companies/actions.ts')
assert(companyActions.includes("rpc('canonical_provision_company'"), 'Company creation must use canonical provisioning')
assert(companyActions.includes('provisionCompanyInvitation'), 'Company access must use verified invitation links')
assert(!companyActions.includes('temporary_password'), 'Company actions still accept temporary passwords')
assert(!companyActions.includes('provisionCompanyUserWithTemporaryPassword'), 'Retired temporary-password provisioning is still reachable')
const invitationFlow = read('lib/auth/companyInvitationFlow.ts')
const invitationMigration = read('supabase/migrations/20260810193450_canonical_access_provisioning_runtime_v1.sql')
const invitationFunctionStart = invitationMigration.indexOf('create or replace function public.canonical_create_tenant_invitation')
const invitationFunctionEnd = invitationMigration.indexOf('revoke all on function public.canonical_create_tenant_invitation', invitationFunctionStart)
const invitationFunction = invitationFunctionStart >= 0 && invitationFunctionEnd > invitationFunctionStart
  ? invitationMigration.slice(invitationFunctionStart, invitationFunctionEnd)
  : ''
assert(invitationFlow.includes('inviteUserByEmail'), 'New tenant users must receive an Auth invitation link')
assert(invitationFlow.includes('supabase.auth.getUser()'), 'Invitation acceptance must verify the current Auth user')
assert(invitationFlow.includes("rpc('canonical_create_tenant_invitation'"), 'Invitation intent must be owned by canonical_create_tenant_invitation')
assert(invitationFunction.includes('insert into public.company_invitations') && invitationFunction.includes("'pending',v_token") && invitationFunction.includes("'status','pending'"), 'Invitation access must remain pending until acceptance')
assert(!invitationFlow.includes('password:'), 'Invitation flow must never assign a password')

for (const relative of [
  'app/admin/companies/[id]/ediel-actions.ts',
  'app/admin/ediel/settings/actions.ts',
  'app/admin/ediel/agt/actions.ts',
  'app/admin/ediel/system-tests/actions.ts',
]) {
  const source = read(relative)
  assert(source.includes('canonical_save_ediel_actor_profile'), `${relative} bypasses the canonical profile RPC`)
  assert(!/from\(["']ediel_actor_settings["']\)[\s\S]{0,180}\.(?:insert|update|upsert)/.test(source), `${relative} still writes actor settings directly`)
}

const provisioningMigration = read(requiredMigrations[4])
assert(provisioningMigration.includes('canonical_provisioning_requests'), 'Global provisioning idempotency registry is missing')
assert(provisioningMigration.includes('pg_advisory_xact_lock'), 'Provisioning idempotency must serialize concurrent retries')
assert(provisioningMigration.includes('canonical_change_tenant_user_access'), 'Atomic tenant access RPC is missing')
assert(provisioningMigration.includes('canonical_actor_is_platform_admin'), 'Access RPC must derive platform authorization from the database')
assert(!provisioningMigration.includes("p_command->>'actor_membership_role'"), 'Access RPC still trusts a client-supplied actor role')
assert(provisioningMigration.includes('target_user_profile_missing_or_inactive'), 'Access RPC must reject inactive target profiles')
assert(provisioningMigration.includes('before insert or update on public.company_invitations'), 'Invitation acceptance guard must cover insert and update')

const edielClaimWorker = read('lib/ediel/outbox/claimOutboxItems.ts')
assert(edielClaimWorker.includes('export async function claimEdielOutboxItem'), 'Single-item Ediel claims must be guarded')
assert((edielClaimWorker.match(/getTenantOperationDecision/g) ?? []).length >= 2, 'Both bulk and single Ediel claims must evaluate tenant operation policy')
const edielSendWorker = read('lib/ediel/outbox/sendOutboxItem.ts')
assert(edielSendWorker.includes('const transportDecision = await getTenantOperationDecision'), 'Ediel transport must recheck tenant state immediately before SMTP')
assert(edielSendWorker.indexOf('const transportDecision = await getTenantOperationDecision') < edielSendWorker.indexOf('await sendEdielMessageViaSmtp'), 'Final tenant decision must happen before irreversible Ediel transport')

const preflightSql = read('scripts/canonical-production-hardening-preflight.sql')
assert(preflightSql.includes('ediel_tenant_relation_quarantine'), 'Preflight must query the canonical tenant-relation quarantine table')
assert(!preflightSql.includes('canonical_tenant_quarantine'), 'Preflight references a nonexistent legacy quarantine table')

const packageJson = JSON.parse(read('package.json'))
assert(packageJson.scripts?.['ops:canonical-production-hardening'] === 'node scripts/canonical-production-hardening-regression.cjs', 'Package regression command is missing')
assert(packageJson.scripts?.['ops:canonical-production-preflight'], 'Package preflight command is missing')
assert(packageJson.scripts?.['ops:canonical-production-db-regression'], 'Package DB regression command is missing')
assert(packageJson.scripts?.['ops:canonical-production-rls-regression'], 'Package RLS regression command is missing')

if (failures.length) {
  console.error(`Canonical production hardening regression failed (${failures.length})`)
  failures.forEach((failure) => console.error(`- ${failure}`))
  process.exit(1)
}
console.log('Canonical production hardening regression passed (permissions, tenant scope, evidence, lifecycle, workers, migrations).')
