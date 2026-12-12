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
//                 customer in A named TT-A-ASSURANCE, and one draft contract for
//                 it. Each row is looked up first and created only when missing;
//                 nothing here is ever deleted (the database keeps contract and
//                 tenant history by design). Inserted rows carry created_by /
//                 updated_by = GRIDEX_E2E_ACTOR_USER_ID. An existing contract is
//                 reused only while it is still a draft. Ids go to GITHUB_ENV
//                 (not secret).
// verify-b-user - the ephemeral tenant B user (created per run by
//                 gridex-staging-e2e-ephemeral-auth.cjs with role company_admin)
//                 has no admin_users row and exactly one active membership, in B.
// check-base-url - TWO_TENANT_E2E_BASE_URL must be https on exactly the staging
//                 OPS host below; run before any password is generated or typed.
// The per-run user is removed by gridex-staging-e2e-ephemeral-auth.cjs cleanup.

const { appendFileSync } = require('node:fs')

const STAGING_PROJECT_REF = 'pqzxwhesganzwyhfmswt'
const STAGING_SUPABASE_URL = `https://${STAGING_PROJECT_REF}.supabase.co`
const STAGING_OPS_HOST = 'gridex-ops-platform-env-staging-div3rsa.vercel.app'
const MARKER_KEY = 'two_tenant_assurance'
const CUSTOMER_MARKER = 'TT-A-ASSURANCE'
const CUSTOMER_SOURCE = 'two_tenant_e2e_test'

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
  return async function request(path, { method = 'GET', body, prefer } = {}) {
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

async function ensureCustomer(request, companyA, actorUserId) {
  const lookup = `/rest/v1/customers?select=id,company_id,is_test_data&company_id=eq.${companyA}` +
    `&first_name=eq.${CUSTOMER_MARKER}&source=eq.${CUSTOMER_SOURCE}`
  let customer = atMostOne(await request(lookup), 'two_tenant_customer_ambiguous')
  if (!customer) {
    customer = single(await request('/rest/v1/customers?select=id,company_id,is_test_data', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        company_id: companyA,
        customer_type: 'private',
        first_name: CUSTOMER_MARKER,
        last_name: 'Tvåtenant',
        status: 'draft',
        is_test_data: true,
        source: CUSTOMER_SOURCE,
        ...audit(actorUserId),
      },
    }), 'two_tenant_customer_not_created')
  }
  if (customer.company_id !== companyA || customer.is_test_data !== true || !uuidPattern.test(customer.id || '')) {
    fail('two_tenant_customer_scope_invalid')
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

async function provision({ env, fetchImpl = fetch, log = console.log } = {}) {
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
  log('Persistent two-tenant TEST fixture ensured (companies A and B, test customer and draft contract in A).')
  return { companyA, companyB, customerId, contractId }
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

module.exports = { provision, verifyBUser, checkBaseUrl, FixtureError, STAGING_SUPABASE_URL, STAGING_OPS_HOST, MARKER_KEY, CUSTOMER_MARKER }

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
