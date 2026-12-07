#!/usr/bin/env node
'use strict'

// Per-run staging E2E identities for .github/workflows/browser-quality-e2e.yml.
//
//   node scripts/gridex-staging-e2e-ephemeral-auth.cjs provision
//   node scripts/gridex-staging-e2e-ephemeral-auth.cjs cleanup
//
// `provision` creates only what GRIDEX_E2E_EPHEMERAL_KINDS asks for:
//   user    - a confirmed Supabase auth user with a random e2e-...@example.invalid
//             address and random password, an active user profile, and one
//             read-only company role (executive_readonly) in the configured
//             staging TEST company through company_memberships + user_roles,
//             the same tables canonical_authenticated_tenant_context reads.
//   api_key - a non-primary tenant_website integration client for the same
//             company, activated through the canonical v2 go-live contract the
//             database enforces (receipt -> credential_created -> launch_ready,
//             whose trigger runs the provisioning smoke and feed checks and
//             completes the receipt). It expires on its own after a few hours.
// Every value is masked with ::add-mask:: before it is written to GITHUB_ENV;
// identifiers are written as soon as each resource exists so an `if: always()`
// `cleanup` step can revoke the key and delete the user and its membership even
// when provisioning stops half way. Nothing secret is ever printed.

const { appendFileSync } = require('node:fs')
const { createHash, randomBytes } = require('node:crypto')

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const positivePattern = /^[1-9][0-9]*$/
const projectRefPattern = /^[a-z0-9]{20}$/
const originPattern = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?$/
const errorCodePattern = /^[A-Za-z0-9_.:-]{1,120}$/

const BROWSER_ROLE_KEY = 'executive_readonly'
const BROWSER_MEMBERSHIP_ROLE = 'viewer'
const API_SCOPES = Object.freeze(['integration_context.read', 'website_contracts.read'])
const API_RATE_LIMIT_PER_MINUTE = 5000
const API_KEY_LIFETIME_MS = 6 * 60 * 60 * 1000
const MARKER_KEY = 'gridex_e2e_ephemeral_run'

class EphemeralAuthError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code)
    this.code = code
  }
}

function fail(code, detail) {
  throw new EphemeralAuthError(code, detail)
}

function readConfig(env) {
  const projectRef = String(env.GRIDEX_E2E_STAGING_PROJECT_REF || '').trim()
  const supabaseUrl = String(env.GRIDEX_E2E_SUPABASE_URL || '').trim().replace(/\/$/, '')
  const serviceKey = String(env.GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY || '').trim()
  const companyId = String(env.GRIDEX_E2E_REAL_COMPANY_ID || '').trim().toLowerCase()
  const actorUserId = String(env.GRIDEX_E2E_ACTOR_USER_ID || '').trim().toLowerCase()
  const run = String(env.GITHUB_RUN_ID || '').trim()
  const attempt = String(env.GITHUB_RUN_ATTEMPT || '').trim()

  if (!projectRefPattern.test(projectRef)) fail('staging_project_ref_missing')
  // The service role key may only ever be sent to the declared staging project.
  if (supabaseUrl !== `https://${projectRef}.supabase.co`) fail('staging_supabase_url_not_staging_project')
  if (!serviceKey) fail('staging_service_role_key_missing')
  if (!uuidPattern.test(companyId)) fail('staging_company_id_missing')
  if (!uuidPattern.test(actorUserId)) fail('staging_actor_user_id_missing')
  if (!positivePattern.test(run) || !positivePattern.test(attempt)) fail('workflow_run_identity_missing')
  return { supabaseUrl, serviceKey, companyId, actorUserId, run, attempt, marker: `gh-${run}-${attempt}` }
}

function parseKinds(value) {
  const kinds = String(value || '').split(',').map((kind) => kind.trim()).filter(Boolean)
  if (kinds.length === 0 || kinds.some((kind) => kind !== 'user' && kind !== 'api_key')) {
    fail('ephemeral_kinds_invalid', 'GRIDEX_E2E_EPHEMERAL_KINDS must list user and/or api_key')
  }
  return new Set(kinds)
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
      // Only a database/auth error code is surfaced: never the request payload.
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

function makeEnvWriter(env, emit) {
  const file = env.GITHUB_ENV
  if (!file) fail('github_env_missing')
  return function exportValue(name, value, { secret = true } = {}) {
    const text = String(value)
    if (!/^[A-Z0-9_]+$/.test(name) || /[\r\n]/.test(text) || text.length === 0) fail('github_env_value_invalid', name)
    if (secret) emit(`::add-mask::${text}`)
    appendFileSync(file, `${name}=${text}\n`)
  }
}

async function requireStagingTestCompany(request, companyId) {
  const rows = await request(
    `/rest/v1/companies?select=id,status,is_active,operating_environment&id=eq.${companyId}`,
  )
  if (!Array.isArray(rows) || rows.length !== 1) fail('staging_company_not_found')
  const [company] = rows
  if (company.status !== 'active' || company.is_active !== true) fail('staging_company_not_active')
  // Ephemeral credentials are only ever granted inside a TEST tenant.
  if (company.operating_environment !== 'test') fail('staging_company_not_test_environment')
}

function generatePassword(random) {
  return `${random(24).toString('base64url')}-Aa1`
}

function generateApiToken(random) {
  // Same shape as lib/integrations/apiClientSecrets.ts: 12-char lookup prefix.
  const keyPrefix = `gdxp_${random(8).toString('hex').slice(0, 7)}`
  const token = `${keyPrefix}.${random(32).toString('base64url')}`
  return { token, keyPrefix, secretHash: createHash('sha256').update(token).digest('hex') }
}

async function provisionUser({ config, request, exportValue, random }) {
  const roles = await request(`/rest/v1/roles?select=id,key,scope,is_active&key=eq.${BROWSER_ROLE_KEY}`)
  if (!Array.isArray(roles) || roles.length !== 1 || roles[0].scope !== 'company' || roles[0].is_active === false ||
      !uuidPattern.test(roles[0].id || '')) {
    fail('staging_browser_role_unavailable', BROWSER_ROLE_KEY)
  }
  const roleId = roles[0].id

  const email = `e2e-${config.run}-${config.attempt}-${random(6).toString('hex')}@example.invalid`
  const password = generatePassword(random)
  const user = await request('/auth/v1/admin/users', {
    method: 'POST',
    body: { email, password, email_confirm: true, user_metadata: { [MARKER_KEY]: config.marker } },
  })
  if (!uuidPattern.test(user?.id || '')) fail('staging_auth_user_not_created')
  exportValue('GRIDEX_E2E_EPHEMERAL_USER_ID', user.id)

  const now = new Date().toISOString()
  await request('/rest/v1/user_profiles?on_conflict=id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: { id: user.id, email, full_name: 'Gridex staging E2E (ephemeral)', user_status: 'active' },
  })
  await request('/rest/v1/company_memberships', {
    method: 'POST',
    prefer: 'return=minimal',
    body: {
      company_id: config.companyId,
      user_id: user.id,
      membership_role: BROWSER_MEMBERSHIP_ROLE,
      role_id: roleId,
      role_key: BROWSER_ROLE_KEY,
      status: 'active',
      is_active: true,
      accepted_at: now,
      joined_at: now,
      metadata: { [MARKER_KEY]: config.marker },
    },
  })
  await request('/rest/v1/user_roles', {
    method: 'POST',
    prefer: 'return=minimal',
    body: {
      user_id: user.id,
      company_id: config.companyId,
      role_id: roleId,
      role: BROWSER_ROLE_KEY,
      status: 'active',
      is_active: true,
    },
  })

  exportValue('GRIDEX_E2E_BROWSER_EMAIL', email)
  exportValue('GRIDEX_E2E_BROWSER_PASSWORD', password)
}

async function provisionApiKey({ config, request, exportValue, random, allowedOrigin, now }) {
  if (!originPattern.test(allowedOrigin || '')) fail('staging_api_allowed_origin_invalid')
  const credential = generateApiToken(random)
  const idempotencyKey = `staging-e2e-ephemeral:${config.marker}:${random(6).toString('hex')}`

  const receipts = await request('/rest/v1/tenant_website_installation_receipts?select=id', {
    method: 'POST',
    prefer: 'return=representation',
    body: {
      company_id: config.companyId,
      environment: 'staging',
      profile_key: 'tenant_website',
      idempotency_key: idempotencyKey,
      state: 'company_ready',
      allowed_origins: [allowedOrigin],
      scopes: [...API_SCOPES],
      readiness_blockers: [],
      created_by: config.actorUserId,
    },
  })
  const receiptId = Array.isArray(receipts) ? receipts[0]?.id : null
  if (!uuidPattern.test(receiptId || '')) fail('staging_api_receipt_not_created')
  exportValue('GRIDEX_E2E_EPHEMERAL_RECEIPT_ID', receiptId, { secret: false })

  const clients = await request('/rest/v1/integration_api_clients?select=id', {
    method: 'POST',
    prefer: 'return=representation',
    body: {
      company_id: config.companyId,
      name: `Staging E2E ephemeral ${config.marker}`,
      status: 'active',
      key_prefix: credential.keyPrefix,
      secret_hash: credential.secretHash,
      scopes: [...API_SCOPES],
      allowed_origins: [allowedOrigin],
      allowed_ips: [],
      rate_limit_per_minute: API_RATE_LIMIT_PER_MINUTE,
      expires_at: new Date(now() + API_KEY_LIFETIME_MS).toISOString(),
      created_by: config.actorUserId,
      permission_groups: [],
      purpose_label: 'Staging E2E ephemeral',
      profile_key: 'tenant_website',
      launch_ready: false,
      launch_blockers: [{ code: 'provisioning_preflight_pending' }],
      metadata: {
        // Never the tenant's primary website client: the primary-client guard
        // and the canonical provisioning RPC leave non-primary clients alone.
        primary: false,
        environment: 'staging',
        provisioning_idempotency_key: idempotencyKey,
        provisioning_receipt_id: receiptId,
        tenant_identity_source: 'api_key',
        go_live_flow: 'canonical_tenant_website_v2',
        token_display: 'never_displayed',
        [MARKER_KEY]: config.marker,
      },
    },
  })
  const clientId = Array.isArray(clients) ? clients[0]?.id : null
  if (!uuidPattern.test(clientId || '')) fail('staging_api_client_not_created')
  exportValue('GRIDEX_E2E_EPHEMERAL_API_CLIENT_ID', clientId, { secret: false })

  await request(
    `/rest/v1/tenant_website_installation_receipts?id=eq.${receiptId}&company_id=eq.${config.companyId}`,
    { method: 'PATCH', prefer: 'return=minimal', body: { api_client_id: clientId, state: 'credential_created' } },
  )
  // The launch-ready trigger runs the provisioning smoke and public contract
  // feed checks and completes the receipt, or rejects the update with a code.
  const ready = await request(
    `/rest/v1/integration_api_clients?select=id,launch_ready&id=eq.${clientId}&company_id=eq.${config.companyId}`,
    { method: 'PATCH', prefer: 'return=representation', body: { launch_ready: true, launch_blockers: [] } },
  )
  if (!Array.isArray(ready) || ready.length !== 1 || ready[0].launch_ready !== true) fail('staging_api_client_not_launch_ready')
  const completed = await request(
    `/rest/v1/tenant_website_installation_receipts?select=state,completed_at&id=eq.${receiptId}&company_id=eq.${config.companyId}`,
  )
  if (!Array.isArray(completed) || completed[0]?.state !== 'completed' || !completed[0]?.completed_at) {
    fail('staging_api_receipt_not_completed')
  }

  exportValue('GRIDEX_E2E_K6_BEARER_TOKEN', credential.token)
}

async function cleanup({ env, fetchImpl = fetch, log = console.log, now = Date.now } = {}) {
  const clientId = String(env.GRIDEX_E2E_EPHEMERAL_API_CLIENT_ID || '').trim()
  const userId = String(env.GRIDEX_E2E_EPHEMERAL_USER_ID || '').trim()
  if (!clientId && !userId) {
    log('No ephemeral staging identity was provisioned in this job.')
    return
  }
  const config = readConfig(env)
  const request = createClient(config, fetchImpl)
  const failures = []

  if (clientId) {
    try {
      if (!uuidPattern.test(clientId)) fail('ephemeral_api_client_id_invalid')
      // Bound to this company and this run's marker: never revokes a foreign key.
      await request(
        `/rest/v1/integration_api_clients?id=eq.${clientId}&company_id=eq.${config.companyId}` +
          `&metadata->>${MARKER_KEY}=eq.${config.marker}&status=neq.revoked`,
        {
          method: 'PATCH',
          prefer: 'return=minimal',
          body: {
            status: 'revoked',
            revoked_at: new Date(now()).toISOString(),
            revoke_reason: 'security_revocation: staging E2E ephemeral credential cleanup',
            launch_ready: false,
            launch_blockers: [{ code: 'api_client_revoked' }],
            updated_at: new Date(now()).toISOString(),
          },
        },
      )
      log('Ephemeral staging API key revoked.')
    } catch (error) {
      failures.push(error.message)
    }
  }

  if (userId) {
    try {
      if (!uuidPattern.test(userId)) fail('ephemeral_user_id_invalid')
      const user = await request(`/auth/v1/admin/users/${userId}`, { allowNotFound: true })
      if (user) {
        // Refuse to delete anything this run did not create.
        if (user.id !== userId || user.user_metadata?.[MARKER_KEY] !== config.marker ||
            !/^e2e-[0-9]+-[0-9]+-[0-9a-f]+@example\.invalid$/.test(user.email || '')) {
          fail('ephemeral_user_identity_mismatch')
        }
        await request(`/rest/v1/user_roles?user_id=eq.${userId}&company_id=eq.${config.companyId}`, {
          method: 'DELETE', prefer: 'return=minimal',
        })
        await request(`/rest/v1/company_memberships?user_id=eq.${userId}&company_id=eq.${config.companyId}`, {
          method: 'DELETE', prefer: 'return=minimal',
        })
        await request(`/auth/v1/admin/users/${userId}`, { method: 'DELETE', allowNotFound: true })
      }
      log('Ephemeral staging user and membership deleted.')
    } catch (error) {
      failures.push(error.message)
    }
  }

  if (failures.length > 0) fail('ephemeral_cleanup_failed', failures.join('; '))
}

async function provision({
  env,
  fetchImpl = fetch,
  emit = console.log,
  random = randomBytes,
  now = Date.now,
} = {}) {
  const config = readConfig(env)
  const kinds = parseKinds(env.GRIDEX_E2E_EPHEMERAL_KINDS)
  const request = createClient(config, fetchImpl)
  const exported = {}
  const writeEnv = makeEnvWriter(env, emit)
  const exportValue = (name, value, options) => {
    writeEnv(name, value, options)
    exported[name] = String(value)
  }

  try {
    await requireStagingTestCompany(request, config.companyId)
    if (kinds.has('user')) await provisionUser({ config, request, exportValue, random })
    if (kinds.has('api_key')) {
      const allowedOrigin = String(env.GRIDEX_E2E_EPHEMERAL_ALLOWED_ORIGIN || '').trim().replace(/\/$/, '')
      await provisionApiKey({ config, request, exportValue, random, allowedOrigin, now })
    }
  } catch (error) {
    // Roll back whatever exists now; the always() cleanup step repeats this idempotently.
    await cleanup({ env: { ...env, ...exported }, fetchImpl, log: () => {}, now }).catch(() => {})
    throw error
  }
  emit(`Ephemeral staging identity provisioned for ${[...kinds].join(' and ')}.`)
  return exported
}

module.exports = { provision, cleanup, EphemeralAuthError, MARKER_KEY, API_SCOPES, BROWSER_ROLE_KEY }

if (require.main === module) {
  const action = process.argv[2]
  const run = action === 'provision' ? provision : action === 'cleanup' ? cleanup : null
  if (!run) {
    console.error('usage: gridex-staging-e2e-ephemeral-auth.cjs provision|cleanup')
    process.exit(2)
  }
  run({ env: process.env }).catch((error) => {
    console.error(error instanceof EphemeralAuthError ? error.message : 'ephemeral_auth_unexpected_failure')
    process.exitCode = 1
  })
}
