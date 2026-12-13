#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { stagingProjectTargetError } from './lib/e2e-staging-project.mjs'
import {
  isValidSwedishOrganizationNumber,
  syntheticSwedishOrganizationNumber,
} from '../e2e/production/helpers/swedish-organization-number.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const artifactDir = path.join(root, 'e2e-artifacts')
fs.mkdirSync(artifactDir, { recursive: true })

const baseUrl = String(process.env.GRIDEX_E2E_SUPABASE_URL || process.env.SUPABASE_URL || '').replace(/\/$/, '')
const serviceKey = String(process.env.GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '')
const actorUserId = String(process.env.GRIDEX_E2E_ACTOR_USER_ID || '').trim()
const confirmedStaging = process.env.GRIDEX_E2E_CONFIRM_STAGING === 'YES'
const allowMutation = process.env.GRIDEX_E2E_ALLOW_MUTATION === 'YES'
const targetKind = String(process.env.GRIDEX_E2E_TARGET || '').toLowerCase()
const stagingProjectRef = String(process.env.GRIDEX_E2E_STAGING_PROJECT_REF || '').trim()

function fail(message) {
  console.error(message)
  process.exit(2)
}

if (!baseUrl || !serviceKey || !actorUserId) {
  fail('Runtime tenant E2E requires GRIDEX_E2E_SUPABASE_URL, GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY and GRIDEX_E2E_ACTOR_USER_ID.')
}
if (!confirmedStaging || !allowMutation || targetKind !== 'staging') {
  fail('Runtime tenant E2E is mutating and staging-only. Set GRIDEX_E2E_TARGET=staging, GRIDEX_E2E_CONFIRM_STAGING=YES and GRIDEX_E2E_ALLOW_MUTATION=YES.')
}
if (process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production' && process.env.GRIDEX_E2E_PRODUCTION_CONTEXT === 'YES') {
  fail('Runtime tenant E2E refuses to mutate a production execution context.')
}
const stagingTargetError = stagingProjectTargetError(baseUrl, stagingProjectRef)
if (stagingTargetError === 'production') fail('Runtime tenant E2E refuses the production Supabase project.')
if (stagingTargetError) fail('Runtime tenant E2E requires the approved staging project URL and GRIDEX_E2E_STAGING_PROJECT_REF.')

const headers = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  'Content-Type': 'application/json',
}

async function request(method, relativePath, body) {
  const response = await fetch(`${baseUrl}${relativePath}`, {
    redirect: 'error',
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let payload = null
  if (text) {
    try { payload = JSON.parse(text) } catch { payload = text }
  }
  if (!response.ok) {
    const error = new Error(`${method} ${relativePath} failed with HTTP ${response.status}`)
    error.status = response.status
    error.payload = payload
    throw error
  }
  return payload
}

async function rpc(name, args) {
  return request('POST', `/rest/v1/rpc/${name}`, args)
}

async function company(companyId) {
  const query = new URLSearchParams({
    id: `eq.${companyId}`,
    select: 'id,name,slug,status,lifecycle_state_version,customer_number_prefix',
    limit: '1',
  })
  const rows = await request('GET', `/rest/v1/companies?${query.toString()}`)
  return Array.isArray(rows) ? rows[0] ?? null : null
}

function unwrapObject(payload) {
  if (Array.isArray(payload)) return payload[0] ?? null
  return payload && typeof payload === 'object' ? payload : null
}

function requireField(payload, field, label) {
  const row = unwrapObject(payload)
  const value = row?.[field]
  if (!value) throw new Error(`${label} did not return ${field}: ${JSON.stringify(payload)}`)
  return value
}

async function provisionTenant(input) {
  if (!isValidSwedishOrganizationNumber(input.orgNumber)) {
    throw new Error(`Synthetic tenant organization number is invalid: ${input.orgNumber}`)
  }
  const command = {
    name: input.name,
    slug: input.slug,
    organization_number: input.orgNumber,
    customer_number_prefix: input.prefix,
    primary_contact_email: input.email,
    primary_contact_name: 'Gridex E2E',
    phone: null,
    website: null,
    industry: 'electricity_supplier',
    metadata: { e2e: true, run_id: input.runId },
    actor_user_id: actorUserId,
    idempotency_key: input.idempotencyKey,
  }
  const first = await rpc('canonical_provision_company', { p_command: command })
  const firstId = requireField(first, 'company_id', 'canonical_provision_company')
  const repeated = await rpc('canonical_provision_company', { p_command: command })
  const repeatedId = requireField(repeated, 'company_id', 'canonical_provision_company idempotent replay')
  if (firstId !== repeatedId) throw new Error(`Tenant provisioning idempotency failed: ${firstId} != ${repeatedId}`)
  const row = await company(firstId)
  if (!row) throw new Error(`Provisioned tenant ${firstId} was not readable from companies.`)
  return row
}

async function transition(companyId, targetStatus, reason, suffix) {
  const before = await company(companyId)
  if (!before) throw new Error(`Tenant ${companyId} disappeared before transition to ${targetStatus}.`)
  const expected = Number(before.lifecycle_state_version)
  if (!Number.isSafeInteger(expected) || expected < 0) throw new Error(`Invalid lifecycle_state_version for ${companyId}.`)
  const payload = await rpc('canonical_transition_tenant_lifecycle', {
    p_company_id: companyId,
    p_target_status: targetStatus,
    p_expected_state_version: expected,
    p_reason: reason,
    p_actor_user_id: actorUserId,
    p_idempotency_key: `gridex-e2e:${companyId}:${targetStatus}:v${expected}:${suffix}`,
  })
  const result = unwrapObject(payload)
  if (result?.ok === false) throw new Error(`Lifecycle transition ${before.status} -> ${targetStatus} rejected: ${JSON.stringify(result)}`)
  const after = await company(companyId)
  if (!after || after.status !== targetStatus) {
    throw new Error(`Lifecycle transition expected ${targetStatus}, got ${after?.status ?? 'missing'}. Payload: ${JSON.stringify(payload)}`)
  }
  return after
}

// A freshly provisioned synthetic tenant has none of the production go-live
// prerequisites (admin, website_sales API client, sales channel, legal profile,
// published contracts, Ediel actors/routes/mailbox/BRP/eSett and PRODAT/UTILTS
// evidence). Seeding those would mean fabricating production Ediel evidence, so
// this E2E proves the readiness gate instead: activation must be refused without
// lifecycle change and must name at least this stable core of blockers. Further
// blockers (gridex_tenant_activation_readiness) are recorded, not required.
const ACTIVATION_CORE_BLOCKERS = Object.freeze(['tenant_missing_admin', 'tenant_ediel_go_live_not_ready'])
const INACTIVE_LIFECYCLE_STATUSES = Object.freeze(['paused', 'suspended', 'archived', 'blocked', 'pending_deletion', 'deleted_test_only'])

async function expectActivationRefused(companyId, reason, suffix) {
  const before = await company(companyId)
  if (!before) throw new Error(`Tenant ${companyId} disappeared before readiness-gated activation probe.`)
  const expected = Number(before.lifecycle_state_version)
  if (!Number.isSafeInteger(expected) || expected < 0) throw new Error(`Invalid lifecycle_state_version for ${companyId}.`)
  const payload = await rpc('canonical_transition_tenant_lifecycle', {
    p_company_id: companyId,
    p_target_status: 'active',
    p_expected_state_version: expected,
    p_reason: reason,
    p_actor_user_id: actorUserId,
    p_idempotency_key: `gridex-e2e:${companyId}:active-refused:v${expected}:${suffix}`,
  })
  const result = unwrapObject(payload)
  if (result?.code !== 'tenant_not_operationally_ready' || result?.changed !== false) {
    throw new Error(`Readiness gate did not refuse activation of unprepared tenant: ${JSON.stringify(payload)}`)
  }
  if (result?.readiness?.ready !== false) {
    throw new Error(`Readiness refusal did not report ready=false: ${JSON.stringify(payload)}`)
  }
  const reasons = Array.isArray(result.blocking_reasons) ? result.blocking_reasons : []
  const codes = [...new Set(reasons.map((item) => item?.code).filter(Boolean))].sort()
  const core = [...ACTIVATION_CORE_BLOCKERS]
  if (INACTIVE_LIFECYCLE_STATUSES.includes(String(before.status).toLowerCase())) core.push('tenant_lifecycle_not_active')
  const missingCore = core.filter((code) => !codes.includes(code))
  if (missingCore.length > 0) {
    throw new Error(`Readiness refusal lacks core blockers ${JSON.stringify(missingCore)}; observed ${JSON.stringify(codes)}.`)
  }
  const ediel = reasons.find((item) => item?.code === 'tenant_ediel_go_live_not_ready')
  if (!Array.isArray(ediel?.details) || ediel.details.length === 0) {
    throw new Error(`Ediel go-live blocker lacks concrete details: ${JSON.stringify(ediel)}`)
  }
  const after = await company(companyId)
  if (!after || after.status !== before.status || Number(after.lifecycle_state_version) !== expected) {
    throw new Error(`Refused activation mutated tenant lifecycle: ${JSON.stringify({ before, after })}`)
  }
  return { refused: true, status: after.status, required_core: core.sort(), observed_blocking_codes: codes, ediel_details: ediel.details }
}

async function createInvitation(companyId, runId) {
  const email = `gridex-e2e-${runId}@example.invalid`
  const command = {
    company_id: companyId,
    actor_user_id: actorUserId,
    email,
    full_name: 'Gridex E2E Tenant Admin',
    membership_role: 'company_admin',
    role_key: 'company_admin',
    staff_operation: 'invite',
    channel: 'ops',
    source: 'gridex_tenant_runtime_e2e',
    idempotency_key: `gridex-e2e-invite:${companyId}:${runId}`,
  }
  const first = unwrapObject(await rpc('canonical_create_tenant_invitation', { p_command: command }))
  const invitationId = first?.invitation_id
  if (first?.company_id !== companyId || typeof invitationId !== 'string' || !invitationId.trim()) {
    throw new Error('Canonical OPS invitation did not return an invitation for the requested tenant.')
  }
  const repeated = unwrapObject(await rpc('canonical_create_tenant_invitation', { p_command: command }))
  if (repeated?.company_id !== companyId || repeated.invitation_id !== invitationId) {
    throw new Error('Canonical OPS invitation replay changed the tenant or invitation.')
  }
  return { invitationId, email }
}

async function expectInvitationBlocked(companyId, runId) {
  const before = await company(companyId).catch(() => { throw new Error('Paused invitation preflight could not read the tenant.') })
  const stateVersion = Number(before?.lifecycle_state_version)
  if (before?.id !== companyId || before.status !== 'paused' || before.lifecycle_state_version == null
      || !Number.isSafeInteger(stateVersion) || stateVersion < 0) {
    throw new Error('Paused invitation probe requires the exact paused tenant and a valid state version.')
  }

  const idempotencyKey = `gridex-e2e-paused-invite:${companyId}:${runId}`
  let refused = false
  try {
    await rpc('canonical_create_tenant_invitation', {
      p_command: {
        company_id: companyId,
        actor_user_id: actorUserId,
        email: `gridex-e2e-paused-${runId}@example.invalid`,
        full_name: 'Paused tenant write probe',
        membership_role: 'company_admin',
        role_key: 'company_admin',
        staff_operation: 'invite',
        channel: 'ops',
        source: 'gridex_tenant_runtime_e2e_paused_probe',
        idempotency_key: idempotencyKey,
      },
    })
  } catch (error) {
    if (error?.status !== 400 || error.payload?.code !== '23514'
        || error.payload?.message !== 'staff_company_not_operational') {
      const status = Number.isInteger(error?.status) ? ` (HTTP ${error.status})` : ''
      throw new Error(`Paused invitation did not receive the canonical OPS refusal${status}.`)
    }
    refused = true
  }
  if (!refused) throw new Error('Paused tenant did not return the canonical OPS invitation refusal.')

  const scope = { company_id: `eq.${companyId}`, idempotency_key: `eq.${idempotencyKey}`, select: 'id', limit: '1' }
  const [invitations, jobs, events, after] = await Promise.all([
    request('GET', `/rest/v1/company_invitations?${new URLSearchParams(scope)}`),
    request('GET', `/rest/v1/company_provisioning_jobs?${new URLSearchParams({ ...scope, job_key: 'eq.auth_invite' })}`),
    request('GET', `/rest/v1/canonical_event_outbox?${new URLSearchParams({ ...scope, topic: 'eq.tenant.invitation.created' })}`),
    company(companyId),
  ]).catch(() => { throw new Error('Paused invitation refusal could not be verified.') })
  if (!Array.isArray(invitations) || invitations.length !== 0 || !Array.isArray(jobs) || jobs.length !== 0
      || !Array.isArray(events) || events.length !== 0) {
    throw new Error('Paused invitation refusal left a write or could not be verified.')
  }
  if (after?.id !== companyId || after.status !== 'paused' || after.lifecycle_state_version == null
      || Number(after.lifecycle_state_version) !== stateVersion) {
    throw new Error('Paused invitation refusal changed or lost the saved tenant lifecycle state.')
  }
  return { blocked: true, mode: 'canonical_staff_gate', code: 'staff_company_not_operational', stateVersion }
}

function runContractRoundtrip(companyId) {
  const child = spawnSync(
    process.execPath,
    ['--experimental-strip-types', 'scripts/gridex-contract-staging-roundtrip.mjs'],
    {
      cwd: root,
      env: {
        ...process.env,
        SUPABASE_URL: baseUrl,
        SUPABASE_SERVICE_ROLE_KEY: serviceKey,
        GRIDEX_CONTRACT_TEST_COMPANY_ID: companyId,
        GRIDEX_CONTRACT_TEST_ACTOR_ID: actorUserId,
        GRIDEX_CONTRACT_TEST_CONFIRM_STAGING: 'YES',
        VERCEL_ENV: 'preview',
      },
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
    },
  )
  if (child.status !== 0) {
    throw new Error(`Contract staging roundtrip failed for tenant ${companyId}: ${(child.stderr || child.stdout || '').slice(-4000)}`)
  }
  return (child.stdout || '').trim().split('\n').slice(-3)
}

const startedAt = new Date().toISOString()
const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const evidence = {
  run_id: runId,
  started_at: startedAt,
  target: 'staging',
  safety: {
    production_mutation_allowed: false,
    hard_delete_allowed: false,
    invitation_recipient_domain: 'example.invalid',
  },
  checks: [],
  tenants: {},
}

async function check(name, fn) {
  const started = Date.now()
  try {
    const detail = await fn()
    evidence.checks.push({ name, status: 'passed', duration_ms: Date.now() - started, detail: detail ?? null })
    console.log(`PASS ${name}`)
    return detail
  } catch (error) {
    evidence.checks.push({
      name,
      status: 'failed',
      duration_ms: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}

try {
  const suffix = runId.replace(/[^a-z0-9]/gi, '').slice(-10).toLowerCase()
  const tenantAOrganizationNumber = syntheticSwedishOrganizationNumber(`${runId}:tenant-a`)
  const tenantBOrganizationNumber = syntheticSwedishOrganizationNumber(`${runId}:tenant-b`)
  const tenantA = await check('provision tenant A idempotently', () => provisionTenant({
    runId,
    name: `GRIDEX E2E Operational ${suffix}`,
    slug: `gridex-e2e-operational-${suffix}`,
    orgNumber: tenantAOrganizationNumber,
    prefix: `EA${suffix.slice(-6).toUpperCase()}`,
    email: `gridex-e2e-owner-a-${suffix}@example.invalid`,
    idempotencyKey: `gridex-e2e-provision-a:${runId}`,
  }))
  evidence.tenants.operational = { id: tenantA.id, initial_status: tenantA.status }

  if (tenantA.status !== 'onboarding') throw new Error(`Fresh tenant A must start in onboarding, got ${tenantA.status}.`)
  const refusedA = await check('readiness gate refuses activating unprepared tenant A', () => expectActivationRefused(tenantA.id, 'Gridex runtime E2E readiness-gated activation probe', 'activate-a'))
  evidence.tenants.operational.activation_refused = refusedA

  await check('create tenant A durable admin invitation idempotently', () => createInvitation(tenantA.id, runId))
  await check('create/read/delete canonical contract for tenant A', () => runContractRoundtrip(tenantA.id))

  await check('pause tenant A', () => transition(tenantA.id, 'paused', 'Gridex runtime E2E pause guard', 'pause-a'))
  await check('paused tenant rejects new writes', () => expectInvitationBlocked(tenantA.id, runId))
  await check('paused unprepared tenant A cannot bypass readiness by resuming', () => expectActivationRefused(tenantA.id, 'Gridex runtime E2E resume must stay readiness-gated', 'resume-a'))
  await check('close tenant A terminally', () => transition(tenantA.id, 'closed', 'Gridex runtime E2E terminal close', 'close-a'))

  await check('closed tenant A cannot reactivate', async () => {
    try {
      await transition(tenantA.id, 'active', 'This transition must be rejected', 'illegal-reactivate-a')
    } catch (error) {
      return { rejected: true, error: error instanceof Error ? error.message : String(error) }
    }
    throw new Error('Closed tenant was incorrectly reactivated.')
  })

  const tenantB = await check('provision tenant B for safe tombstone flow', () => provisionTenant({
    runId,
    name: `GRIDEX E2E Disposable ${suffix}`,
    slug: `gridex-e2e-disposable-${suffix}`,
    orgNumber: tenantBOrganizationNumber,
    prefix: `EB${suffix.slice(-6).toUpperCase()}`,
    email: `gridex-e2e-owner-b-${suffix}@example.invalid`,
    idempotencyKey: `gridex-e2e-provision-b:${runId}`,
  }))
  evidence.tenants.disposable = { id: tenantB.id, initial_status: tenantB.status }
  await check('move tenant B to pending_deletion', () => transition(tenantB.id, 'pending_deletion', 'Gridex runtime E2E test-only retirement', 'delete-b-1'))
  const tombstone = await check('tombstone tenant B without hard delete', () => transition(tenantB.id, 'deleted_test_only', 'Gridex runtime E2E terminal tombstone', 'delete-b-2'))
  evidence.tenants.disposable.final_status = tombstone.status

  evidence.status = 'passed'
  evidence.finished_at = new Date().toISOString()
  fs.writeFileSync(path.join(artifactDir, 'gridex-tenant-runtime-e2e.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  console.log('Gridex runtime tenant E2E passed: canonical provisioning -> idempotency -> readiness-gated activation refusal -> invitation -> contract -> pause guard -> gated resume refusal -> terminal lifecycle -> tombstone.')
} catch (error) {
  evidence.status = 'failed'
  evidence.finished_at = new Date().toISOString()
  evidence.error = error instanceof Error ? error.message : String(error)
  fs.writeFileSync(path.join(artifactDir, 'gridex-tenant-runtime-e2e.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  console.error(error)
  process.exit(1)
}
