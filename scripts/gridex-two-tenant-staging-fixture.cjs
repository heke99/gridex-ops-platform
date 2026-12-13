#!/usr/bin/env node
'use strict'

// Persistent two-tenant fixture for .github/workflows/two-tenant-staging-e2e.yml.
//
//   node scripts/gridex-two-tenant-staging-fixture.cjs provision
//   node scripts/gridex-two-tenant-staging-fixture.cjs verify-b-user
//   node scripts/gridex-two-tenant-staging-fixture.cjs check-base-url
//
// STAGING ONLY: the Supabase URL must be exactly the staging project below; any
// other value stops before a request is made.
//
// provision     - idempotent ensure of PERMANENT staging test data: two TEST
//                 companies (operating_environment 'test') found by the fixed
//                 metadata marker two_tenant_assurance = a | b, one is_test_data
//                 customer in A named TT-A-ASSURANCE, one draft contract for
//                 it, and one is_test_data customer in B named TT-B-ASSURANCE
//                 (positive control for the registry search). Each row is looked up first and created only when missing;
//                 nothing here is ever deleted (the database keeps contract and
//                 tenant history by design). Inserted rows carry created_by /
//                 updated_by = GRIDEX_E2E_ACTOR_USER_ID. An existing contract is
//                 reused only while it is still a draft. Ids go to GITHUB_ENV
//                 (not secret).
//                 It then ensures the persistent ANCHOR admin of B: auth user
//                 two-tenant-b-anchor@example.invalid (app_metadata and
//                 user_metadata two_tenant_assurance = anchor), created through
//                 the GoTrue admin API with a random password that is discarded
//                 at once, with an active user profile, an active company_admin
//                 membership in B and the matching user_roles row (the same rows
//                 gridex-staging-e2e-ephemeral-auth.cjs writes). It is never a
//                 platform admin. It keeps B at >= 1 functioning admin (see
//                 guard_last_functioning_tenant_admin in supabase/schema.sql), so
//                 the per-run company_admin can be removed without weakening that
//                 guard.
//                 Finally it sweeps stale ephemeral users of earlier runs: only
//                 e2e-...@example.invalid users carrying the ephemeral run marker,
//                 whose every membership and role is in B and who are not platform
//                 admins; never the anchor, never this run's user. Same deletion
//                 order and identity checks as the ephemeral cleanup. Only counts
//                 are logged.
// verify-b-user - the ephemeral tenant B user (created per run by
//                 gridex-staging-e2e-ephemeral-auth.cjs with role company_admin)
//                 has no admin_users row and exactly one active membership, in B.
// check-base-url - TWO_TENANT_E2E_BASE_URL must be https on exactly the staging
//                 OPS host below; run before any password is generated or typed.
// The per-run user is removed by gridex-staging-e2e-ephemeral-auth.cjs cleanup; a
// user a failed cleanup left behind is removed by the next run's provision sweep.

const { appendFileSync } = require('node:fs')
const { randomBytes } = require('node:crypto')

const STAGING_PROJECT_REF = 'pqzxwhesganzwyhfmswt'
const STAGING_SUPABASE_URL = `https://${STAGING_PROJECT_REF}.supabase.co`
const STAGING_OPS_HOST = 'gridex-ops-platform-env-staging-div3rsa.vercel.app'
const MARKER_KEY = 'two_tenant_assurance'
const CUSTOMER_MARKER = 'TT-A-ASSURANCE'
// Tenant B's own TEST customer: the positive control for the registry search (B must see it).
const CUSTOMER_MARKER_B = 'TT-B-ASSURANCE'
const CUSTOMER_SOURCE = 'two_tenant_e2e_test'
const ANCHOR_EMAIL = 'two-tenant-b-anchor@example.invalid'
const ANCHOR_MARKER = 'anchor'
const ANCHOR_ROLE_KEY = 'company_admin'
// Must match gridex-staging-e2e-ephemeral-auth.cjs (user_metadata marker and address shape).
const EPHEMERAL_MARKER_KEY = 'gridex_e2e_ephemeral_run'
const ephemeralEmailPattern = /^e2e-[0-9]+-[0-9]+-[0-9a-f]+@example\.invalid$/
const ephemeralMarkerPattern = /^gh-[0-9]+-[0-9]+$/
const AUTH_PAGE_SIZE = 1000
const AUTH_MAX_PAGES = 50

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const positivePattern = /^[1-9][0-9]*$/
const errorCodePattern = /^[A-Za-z0-9_.:-]{1,120}$/

class FixtureError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code)
    this.code = code
  }
}
const fail = (code, detail) => { throw new FixtureError(code, detail) }

function readConfig(env) {
  const supabaseUrl = String(env.GRIDEX_E2E_SUPABASE_URL || '').trim().replace(/\/$/, '')
  const serviceKey = String(env.GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY || '').trim()
  const actorUserId = String(env.GRIDEX_E2E_ACTOR_USER_ID || '').trim().toLowerCase()
  const run = String(env.GITHUB_RUN_ID || '').trim()
  const attempt = String(env.GITHUB_RUN_ATTEMPT || '').trim()
  // Hard staging check: the service role key is only ever sent to this project.
  if (supabaseUrl !== STAGING_SUPABASE_URL) fail('two_tenant_supabase_url_not_staging_project')
  const declaredRef = String(env.GRIDEX_E2E_STAGING_PROJECT_REF || '').trim()
  if (declaredRef && declaredRef !== STAGING_PROJECT_REF) fail('two_tenant_project_ref_not_staging_project')
  if (!serviceKey) fail('two_tenant_service_role_key_missing')
  if (!uuidPattern.test(actorUserId)) fail('two_tenant_actor_user_id_missing')
  if (!positivePattern.test(run) || !positivePattern.test(attempt)) fail('workflow_run_identity_missing')
  return { supabaseUrl, serviceKey, actorUserId, run, attempt }
}

// The browser password is only ever typed into the staging OPS deployment.
function checkBaseUrl({ env, log = console.log } = {}) {
  const raw = String(env.TWO_TENANT_E2E_BASE_URL || '').trim()
  let url
  try { url = new URL(raw) } catch { fail('two_tenant_base_url_not_staging_host') }
  if (url.protocol !== 'https:' || url.hostname !== STAGING_OPS_HOST || url.port !== '' ||
      url.username !== '' || url.password !== '' || !['', '/'].includes(url.pathname) || url.search || url.hash) {
    fail('two_tenant_base_url_not_staging_host')
  }
  log(`Staging OPS origin verified: ${STAGING_OPS_HOST}`)
  return url.origin
}

function createClient(config, fetchImpl) {
  return async function request(path, { method = 'GET', body, prefer, allowNotFound = false } = {}) {
    let response
    try {
      response = await fetchImpl(config.supabaseUrl + path, {
        method,
        headers: {
          apikey: config.serviceKey,
          Authorization: `Bearer ${config.serviceKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(prefer ? { Prefer: prefer } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      })
    } catch {
      fail('staging_supabase_unreachable', `${method} ${path.split('?')[0]}`)
    }
    if (allowNotFound && response.status === 404) return null
    if (!response.ok) {
      let code = ''
      try {
        const payload = await response.json()
        const candidate = payload?.message ?? payload?.error_code ?? payload?.code
        if (typeof candidate === 'string' && errorCodePattern.test(candidate)) code = candidate
      } catch {}
      fail('staging_supabase_request_failed', `${method} ${path.split('?')[0]} returned HTTP ${response.status}${code ? ` (${code})` : ''}`)
    }
    if (response.status === 204) return null
    const text = await response.text()
    return text ? JSON.parse(text) : null
  }
}

function makeEnvWriter(env) {
  const file = env.GITHUB_ENV
  if (!file) fail('github_env_missing')
  return (name, value) => {
    const text = String(value)
    if (!/^[A-Z0-9_]+$/.test(name) || /[\r\n]/.test(text) || text.length === 0) fail('github_env_value_invalid', name)
    appendFileSync(file, `${name}=${text}\n`)
  }
}

const single = (rows, code) => {
  if (!Array.isArray(rows) || rows.length !== 1 || !uuidPattern.test(rows[0]?.id || '')) fail(code)
  return rows[0]
}

// At most one row may carry a fixture marker; anything else is refused, never guessed.
function atMostOne(rows, code) {
  if (!Array.isArray(rows) || rows.length > 1) fail(code)
  return rows[0] ?? null
}

const audit = (actorUserId) => ({ created_by: actorUserId, updated_by: actorUserId })

async function ensureCompany(request, side, actorUserId) {
  const marker = side.toLowerCase()
  const lookup = `/rest/v1/companies?select=id,operating_environment,status,is_active&metadata->>${MARKER_KEY}=eq.${marker}`
  let company = atMostOne(await request(lookup), `two_tenant_company_${marker}_ambiguous`)
  if (!company) {
    company = single(await request('/rest/v1/companies?select=id,operating_environment,status,is_active', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        name: `Two-tenant assurance ${side} (staging TEST)`,
        operating_environment: 'test',
        default_environment: 'test',
        live_ediel_enabled: false,
        status: 'active',
        is_active: true,
        metadata: { [MARKER_KEY]: marker },
        ...audit(actorUserId),
      },
    }), `two_tenant_company_${marker}_not_created`)
  }
  if (!uuidPattern.test(company.id || '')) fail(`two_tenant_company_${marker}_invalid`)
  if (company.operating_environment !== 'test') fail('two_tenant_company_not_test_environment', side)
  if (company.status !== 'active' || company.is_active !== true) fail('two_tenant_company_not_active', side)
  return company.id
}

// side 'A' keeps the original error codes; side 'B' uses two_tenant_customer_b_*.
async function ensureCustomer(request, companyId, actorUserId, { marker = CUSTOMER_MARKER, side = 'A' } = {}) {
  const code = side === 'A' ? 'two_tenant_customer' : 'two_tenant_customer_b'
  const lookup = `/rest/v1/customers?select=id,company_id,is_test_data&company_id=eq.${companyId}` +
    `&first_name=eq.${marker}&source=eq.${CUSTOMER_SOURCE}`
  let customer = atMostOne(await request(lookup), `${code}_ambiguous`)
  if (!customer) {
    customer = single(await request('/rest/v1/customers?select=id,company_id,is_test_data', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        company_id: companyId,
        customer_type: 'private',
        first_name: marker,
        last_name: 'Tvåtenant',
        status: 'draft',
        is_test_data: true,
        source: CUSTOMER_SOURCE,
        ...audit(actorUserId),
      },
    }), `${code}_not_created`)
  }
  if (customer.company_id !== companyId || customer.is_test_data !== true || !uuidPattern.test(customer.id || '')) {
    fail(`${code}_scope_invalid`)
  }
  return customer.id
}

async function ensureContract(request, companyA, customerId, actorUserId) {
  // No limit: every contract of the fixture customer is fetched so a second one is
  // refused as ambiguous instead of silently picking the oldest.
  const lookup = `/rest/v1/customer_contracts?select=id,company_id,customer_id,status&company_id=eq.${companyA}` +
    `&customer_id=eq.${customerId}&order=created_at.asc,id.asc`
  let contract = atMostOne(await request(lookup), 'two_tenant_contract_ambiguous')
  // Only a draft is reused; a contract that moved on (signed, active, cancelled, ...)
  // is not the fixture any more and needs a manual decision.
  if (contract && contract.status !== 'draft') fail('two_tenant_contract_not_draft')
  if (!contract) {
    contract = single(await request('/rest/v1/customer_contracts?select=id,company_id,customer_id,status', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        company_id: companyA,
        customer_id: customerId,
        contract_name: `${CUSTOMER_MARKER} avtal`,
        status: 'draft',
        ...audit(actorUserId),
      },
    }), 'two_tenant_contract_not_created')
  }
  if (contract.company_id !== companyA || contract.customer_id !== customerId || contract.status !== 'draft' ||
      !uuidPattern.test(contract.id || '')) {
    fail('two_tenant_contract_scope_invalid')
  }
  return contract.id
}

// Every auth user, page by page (GoTrue has no exact-email filter).
async function listAuthUsers(request) {
  const users = []
  for (let page = 1; page <= AUTH_MAX_PAGES; page++) {
    const payload = await request(`/auth/v1/admin/users?page=${page}&per_page=${AUTH_PAGE_SIZE}`)
    if (!Array.isArray(payload?.users)) fail('two_tenant_auth_user_listing_invalid')
    users.push(...payload.users)
    if (payload.users.length < AUTH_PAGE_SIZE) return users
  }
  fail('two_tenant_auth_user_listing_too_large')
}

const isAnchorMarked = (user) =>
  String(user?.email || '').toLowerCase() === ANCHOR_EMAIL ||
  user?.app_metadata?.[MARKER_KEY] === ANCHOR_MARKER || user?.user_metadata?.[MARKER_KEY] === ANCHOR_MARKER

// The anchor must count as a functioning admin for guard_last_functioning_tenant_admin:
// auth user not deleted, not banned, email confirmed; profile user_status 'active';
// membership active, is_active, role company_admin.
function requireFunctioningAuthUser(user, now) {
  const banned = user.banned_until && Date.parse(user.banned_until) > now()
  if (!user.email_confirmed_at || user.deleted_at || banned) fail('two_tenant_anchor_not_functioning')
}

async function ensureAnchorAdmin(request, companyB, users, { random, now }) {
  const marked = users.filter(isAnchorMarked)
  if (marked.length > 1) fail('two_tenant_anchor_ambiguous')
  let user = marked[0] ?? null
  if (user && (String(user.email || '').toLowerCase() !== ANCHOR_EMAIL ||
      user.app_metadata?.[MARKER_KEY] !== ANCHOR_MARKER || user.user_metadata?.[MARKER_KEY] !== ANCHOR_MARKER)) {
    fail('two_tenant_anchor_marker_mismatch')
  }

  const roles = await request(`/rest/v1/roles?select=id,key,scope,is_active&key=eq.${ANCHOR_ROLE_KEY}`)
  if (!Array.isArray(roles) || roles.length !== 1 || roles[0].scope !== 'company' || roles[0].is_active === false ||
      !uuidPattern.test(roles[0].id || '')) {
    fail('two_tenant_anchor_role_unavailable')
  }
  const roleId = roles[0].id

  if (!user) {
    // The password is random and discarded here: nobody ever signs in as the anchor.
    user = await request('/auth/v1/admin/users', {
      method: 'POST',
      body: {
        email: ANCHOR_EMAIL,
        password: `${random(24).toString('base64url')}-Aa1`,
        email_confirm: true,
        user_metadata: { [MARKER_KEY]: ANCHOR_MARKER },
        app_metadata: { [MARKER_KEY]: ANCHOR_MARKER },
      },
    })
    if (!uuidPattern.test(user?.id || '')) fail('two_tenant_anchor_not_created')
  }
  const userId = String(user.id || '').toLowerCase()
  if (!uuidPattern.test(userId)) fail('two_tenant_anchor_invalid')
  requireFunctioningAuthUser(user, now)

  // Never a platform admin: any admin_users row, active or not, is refused.
  const admins = await request(`/rest/v1/admin_users?select=id&user_id=eq.${userId}`)
  if (!Array.isArray(admins) || admins.length !== 0) fail('two_tenant_anchor_is_platform_admin')

  const profiles = await request(`/rest/v1/user_profiles?select=id,user_status&id=eq.${userId}`)
  if (!Array.isArray(profiles) || profiles.length > 1) fail('two_tenant_anchor_profile_invalid')
  if (profiles.length === 0) {
    await request('/rest/v1/user_profiles?on_conflict=id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: { id: userId, email: ANCHOR_EMAIL, full_name: 'Gridex two-tenant B anchor admin (staging TEST)', user_status: 'active' },
    })
  } else if (profiles[0].user_status !== 'active') {
    fail('two_tenant_anchor_profile_not_active')
  }

  const memberships = await request(
    `/rest/v1/company_memberships?select=company_id,membership_role,status,is_active&user_id=eq.${userId}`,
  )
  if (!Array.isArray(memberships)) fail('two_tenant_anchor_membership_invalid')
  if (memberships.length === 0) {
    const stamp = new Date(now()).toISOString()
    await request('/rest/v1/company_memberships', {
      method: 'POST',
      prefer: 'return=minimal',
      body: {
        company_id: companyB,
        user_id: userId,
        membership_role: ANCHOR_ROLE_KEY,
        role_id: roleId,
        role_key: ANCHOR_ROLE_KEY,
        status: 'active',
        is_active: true,
        accepted_at: stamp,
        joined_at: stamp,
        metadata: { [MARKER_KEY]: ANCHOR_MARKER },
      },
    })
  } else if (memberships.length !== 1 || memberships[0].company_id !== companyB ||
      memberships[0].membership_role !== ANCHOR_ROLE_KEY || memberships[0].status !== 'active' || memberships[0].is_active !== true) {
    fail('two_tenant_anchor_membership_invalid')
  }

  const userRoles = await request(`/rest/v1/user_roles?select=company_id,role_id,role,status,is_active&user_id=eq.${userId}`)
  if (!Array.isArray(userRoles) || userRoles.some((row) => row.company_id !== companyB)) {
    fail('two_tenant_anchor_roles_outside_company_b')
  }
  if (userRoles.length === 0) {
    await request('/rest/v1/user_roles', {
      method: 'POST',
      prefer: 'return=minimal',
      body: { user_id: userId, company_id: companyB, role_id: roleId, role: ANCHOR_ROLE_KEY, status: 'active', is_active: true },
    })
  } else if (!userRoles.some((row) => row.role_id === roleId && row.role === ANCHOR_ROLE_KEY &&
      row.status === 'active' && row.is_active === true)) {
    fail('two_tenant_anchor_role_invalid')
  }
  return userId
}

// Removes ephemeral tenant B users left behind by earlier runs. Errors are reduced
// to counts: request failures would otherwise name a user id in their path.
async function sweepStaleEphemeralUsers(request, companyB, users, { anchorId, currentUserId, currentMarker, log }) {
  const candidates = users.filter((user) => {
    const id = String(user?.id || '').toLowerCase()
    const marker = user?.user_metadata?.[EPHEMERAL_MARKER_KEY]
    return uuidPattern.test(id) && id !== anchorId && id !== currentUserId &&
      ephemeralEmailPattern.test(user.email || '') && typeof marker === 'string' &&
      ephemeralMarkerPattern.test(marker) && marker !== currentMarker && !isAnchorMarked(user)
  })
  let deleted = 0
  let skipped = 0
  let failed = 0
  for (const candidate of candidates) {
    const userId = String(candidate.id).toLowerCase()
    try {
      const memberships = await request(`/rest/v1/company_memberships?select=company_id&user_id=eq.${userId}`)
      const roles = await request(`/rest/v1/user_roles?select=company_id&user_id=eq.${userId}`)
      const admins = await request(`/rest/v1/admin_users?select=id&user_id=eq.${userId}`)
      if (!Array.isArray(memberships) || memberships.length === 0 || memberships.some((row) => row.company_id !== companyB) ||
          !Array.isArray(roles) || roles.some((row) => row.company_id !== companyB) ||
          !Array.isArray(admins) || admins.length !== 0) {
        skipped++
        continue
      }
      // Same identity check and deletion order as gridex-staging-e2e-ephemeral-auth.cjs cleanup.
      const user = await request(`/auth/v1/admin/users/${userId}`, { allowNotFound: true })
      if (!user) { skipped++; continue }
      if (String(user.id || '').toLowerCase() !== userId || user.user_metadata?.[EPHEMERAL_MARKER_KEY] !== candidate.user_metadata[EPHEMERAL_MARKER_KEY] ||
          !ephemeralEmailPattern.test(user.email || '') || isAnchorMarked(user)) {
        skipped++
        continue
      }
      await request(`/rest/v1/user_roles?user_id=eq.${userId}&company_id=eq.${companyB}`, { method: 'DELETE', prefer: 'return=minimal' })
      await request(`/rest/v1/company_memberships?user_id=eq.${userId}&company_id=eq.${companyB}`, { method: 'DELETE', prefer: 'return=minimal' })
      await request(`/auth/v1/admin/users/${userId}`, { method: 'DELETE', allowNotFound: true })
      deleted++
    } catch {
      failed++
    }
  }
  log(`Stale ephemeral tenant B users: ${candidates.length} candidate(s), ${deleted} deleted, ${skipped} skipped, ${failed} failed.`)
  if (failed > 0) fail('two_tenant_stale_sweep_failed', `${failed} of ${candidates.length}`)
  return { candidates: candidates.length, deleted, skipped, failed }
}

async function provision({ env, fetchImpl = fetch, log = console.log, random = randomBytes, now = Date.now } = {}) {
  const config = readConfig(env)
  const request = createClient(config, fetchImpl)
  const exportValue = makeEnvWriter(env)

  const companyA = await ensureCompany(request, 'A', config.actorUserId)
  const companyB = await ensureCompany(request, 'B', config.actorUserId)
  if (companyA === companyB) fail('two_tenant_companies_not_distinct')
  exportValue('TWO_TENANT_E2E_A_COMPANY_ID', companyA)
  exportValue('TWO_TENANT_FIXTURE_B_COMPANY_ID', companyB)
  const customerId = await ensureCustomer(request, companyA, config.actorUserId)
  exportValue('TWO_TENANT_E2E_A_CUSTOMER_ID', customerId)
  exportValue('TWO_TENANT_E2E_A_MARKER', CUSTOMER_MARKER)
  const contractId = await ensureContract(request, companyA, customerId, config.actorUserId)
  exportValue('TWO_TENANT_E2E_A_CONTRACT_ID', contractId)
  const customerB = await ensureCustomer(request, companyB, config.actorUserId, { marker: CUSTOMER_MARKER_B, side: 'B' })
  if (customerB === customerId) fail('two_tenant_customers_not_distinct')
  exportValue('TWO_TENANT_E2E_B_CUSTOMER_ID', customerB)
  exportValue('TWO_TENANT_E2E_B_MARKER', CUSTOMER_MARKER_B)
  log('Persistent two-tenant TEST fixture ensured (companies A and B, test customer and draft contract in A, test customer in B).')

  // The anchor goes first: removing a stale company_admin of B needs another functioning admin.
  const users = await listAuthUsers(request)
  const anchorId = await ensureAnchorAdmin(request, companyB, users, { random, now })
  log('Persistent anchor company_admin of B ensured (not a platform admin).')
  const currentUserId = String(env.GRIDEX_E2E_EPHEMERAL_USER_ID || '').trim().toLowerCase()
  const sweep = await sweepStaleEphemeralUsers(request, companyB, users, {
    anchorId, currentUserId, currentMarker: `gh-${config.run}-${config.attempt}`, log,
  })
  return { companyA, companyB, customerId, contractId, customerB, anchorId, sweep }
}

async function verifyBUser({ env, fetchImpl = fetch, log = console.log } = {}) {
  const config = readConfig(env)
  const request = createClient(config, fetchImpl)
  const userId = String(env.GRIDEX_E2E_EPHEMERAL_USER_ID || '').trim().toLowerCase()
  const companyB = String(env.TWO_TENANT_FIXTURE_B_COMPANY_ID || '').trim().toLowerCase()
  const companyA = String(env.TWO_TENANT_E2E_A_COMPANY_ID || '').trim().toLowerCase()
  if (!uuidPattern.test(userId) || !uuidPattern.test(companyB) || !uuidPattern.test(companyA)) fail('two_tenant_identity_missing')
  // Any admin_users row, active or not, disqualifies the user as a tenant-only admin.
  const admins = await request(`/rest/v1/admin_users?select=id&user_id=eq.${userId}`)
  if (!Array.isArray(admins) || admins.length !== 0) fail('two_tenant_b_user_is_platform_admin')
  const memberships = await request(
    `/rest/v1/company_memberships?select=company_id,membership_role,status,is_active&user_id=eq.${userId}`,
  )
  if (!Array.isArray(memberships) || memberships.length !== 1 || memberships[0].company_id !== companyB ||
      memberships[0].membership_role !== 'company_admin' || memberships[0].status !== 'active' || memberships[0].is_active !== true) {
    fail('two_tenant_b_user_membership_invalid')
  }
  const roles = await request(`/rest/v1/user_roles?select=company_id&user_id=eq.${userId}`)
  if (!Array.isArray(roles) || roles.length === 0 || roles.some((row) => row.company_id !== companyB)) {
    fail('two_tenant_b_user_roles_outside_company_b')
  }
  log('Tenant B user verified: company_admin of B only, not a platform admin.')
}

module.exports = {
  provision, verifyBUser, checkBaseUrl, FixtureError, STAGING_SUPABASE_URL, STAGING_OPS_HOST, MARKER_KEY, CUSTOMER_MARKER, CUSTOMER_MARKER_B,
  ANCHOR_EMAIL, ANCHOR_MARKER,
}

if (require.main === module) {
  const actions = { provision, 'verify-b-user': verifyBUser, 'check-base-url': async (options) => checkBaseUrl(options) }
  const run = actions[process.argv[2]]
  if (!run) {
    console.error('usage: gridex-two-tenant-staging-fixture.cjs provision|verify-b-user|check-base-url')
    process.exit(2)
  }
  run({ env: process.env }).catch((error) => {
    console.error(error instanceof FixtureError ? error.message : 'two_tenant_fixture_unexpected_failure')
    process.exitCode = 1
  })
}
