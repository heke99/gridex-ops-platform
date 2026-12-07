import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { provision, cleanup } = require('../scripts/gridex-staging-e2e-ephemeral-auth.cjs')

const REF = 'pqzxwhesganzwyhfmswt'
const URL_BASE = `https://${REF}.supabase.co`
const SERVICE_KEY = 'service-role-test-key'
const COMPANY = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const USER = '33333333-3333-4333-8333-333333333333'
const ROLE = '44444444-4444-4444-8444-444444444444'
const RECEIPT = '55555555-5555-4555-8555-555555555555'
const CLIENT = '66666666-6666-4666-8666-666666666666'
const PUBLIC_OFFER = '77777777-7777-4777-8777-777777777777'
const OFFER = '88888888-8888-4888-8888-888888888888'
const K6_COMPANY = '99999999-9999-4999-8999-999999999999'
const ORIGIN = 'https://gridex-ops-platform-env-staging-div3rsa.vercel.app'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON request bodies are asserted structurally
type Body = any
type Init = { method?: string; body?: string; headers: Record<string, string>; redirect?: string }
type Call = { method: string; path: string; body: Body; headers: Record<string, string> }
type Reply = { status?: number; json?: unknown }

function json(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function fakeSupabase(overrides: Record<string, Reply> = {}, company: Record<string, unknown> = {}) {
  const calls: Call[] = []
  const fetchImpl = async (url: string, init: Init = { headers: {} }) => {
    expect(url.startsWith(URL_BASE + '/')).toBe(true)
    expect(init.redirect).toBe('error')
    const path = url.slice(URL_BASE.length)
    const method = init.method ?? 'GET'
    const body = init.body === undefined ? undefined : JSON.parse(init.body)
    calls.push({ method, path, body, headers: init.headers })
    const route = `${method} ${path.split('?')[0]}`
    if (overrides[route]) return json(overrides[route].status ?? 200, overrides[route].json)
    switch (route) {
      case 'GET /rest/v1/companies':
        return json(200, [{ id: COMPANY, status: 'active', is_active: true, operating_environment: 'test', ...company }])
      case 'GET /rest/v1/roles':
        return json(200, [{ id: ROLE, key: 'executive_readonly', scope: 'company', is_active: true }])
      case 'POST /auth/v1/admin/users':
        return json(200, { id: USER, email: body.email })
      case 'GET /rest/v1/public_contract_offers':
        return json(200, [{ id: PUBLIC_OFFER }])
      case 'GET /rest/v1/tenant_website_installation_receipts':
        return json(200, [{ state: 'completed', completed_at: '2026-12-06T00:00:00Z' }])
      case 'POST /rest/v1/tenant_website_installation_receipts':
        return json(201, [{ id: RECEIPT }])
      case 'POST /rest/v1/integration_api_clients':
        return json(201, [{ id: CLIENT }])
      case 'PATCH /rest/v1/integration_api_clients':
        return body.status === 'revoked' ? json(204) : json(200, [{ id: CLIENT, launch_ready: true }])
      case `GET /auth/v1/admin/users/${USER}`:
        return json(200, {
          id: USER,
          email: 'e2e-77-2-abcdef012345@example.invalid',
          user_metadata: { gridex_e2e_ephemeral_run: 'gh-77-2' },
        })
      default:
        return json(method === 'POST' ? 201 : 204)
    }
  }
  return { calls, fetchImpl }
}

function baseEnv(kinds: string) {
  const dir = mkdtempSync(join(tmpdir(), 'gridex-ephemeral-'))
  const envFile = join(dir, 'github_env')
  writeFileSync(envFile, '')
  return {
    envFile,
    env: {
      GRIDEX_E2E_STAGING_PROJECT_REF: REF,
      GRIDEX_E2E_SUPABASE_URL: URL_BASE,
      GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
      GRIDEX_E2E_REAL_COMPANY_ID: COMPANY,
      GRIDEX_E2E_ACTOR_USER_ID: ACTOR,
      GITHUB_RUN_ID: '77',
      GITHUB_RUN_ATTEMPT: '2',
      GITHUB_ENV: envFile,
      GRIDEX_E2E_EPHEMERAL_KINDS: kinds,
      GRIDEX_E2E_EPHEMERAL_ALLOWED_ORIGIN: ORIGIN,
    } as Record<string, string>,
  }
}

function envFileValues(file: string) {
  return Object.fromEntries(
    readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => {
      const index = line.indexOf('=')
      return [line.slice(0, index), line.slice(index + 1)]
    }),
  )
}

describe('staging E2E ephemeral auth provisioning', () => {
  it('creates a confirmed random user with a read-only company role and masks every secret', async () => {
    const { env, envFile } = baseEnv('user')
    const { calls, fetchImpl } = fakeSupabase()
    const emitted: string[] = []
    await provision({ env, fetchImpl, emit: (line: string) => emitted.push(line) })

    const values = envFileValues(envFile)
    expect(values.GRIDEX_E2E_BROWSER_EMAIL).toMatch(/^e2e-77-2-[0-9a-f]{12}@example\.invalid$/)
    expect(values.GRIDEX_E2E_BROWSER_PASSWORD.length).toBeGreaterThanOrEqual(32)
    expect(values.GRIDEX_E2E_EPHEMERAL_USER_ID).toBe(USER)
    expect(values.GRIDEX_E2E_K6_BEARER_TOKEN).toBeUndefined()
    for (const name of ['GRIDEX_E2E_BROWSER_EMAIL', 'GRIDEX_E2E_BROWSER_PASSWORD', 'GRIDEX_E2E_EPHEMERAL_USER_ID']) {
      const maskIndex = emitted.indexOf(`::add-mask::${values[name]}`)
      expect(maskIndex).toBeGreaterThanOrEqual(0)
    }
    // Nothing printed contains a secret outside an add-mask command.
    for (const line of emitted.filter((entry) => !entry.startsWith('::add-mask::'))) {
      expect(line).not.toContain(values.GRIDEX_E2E_BROWSER_PASSWORD)
      expect(line).not.toContain(values.GRIDEX_E2E_BROWSER_EMAIL)
    }

    const createUser = calls.find((call) => call.method === 'POST' && call.path === '/auth/v1/admin/users')!
    expect(createUser.body).toMatchObject({
      email: values.GRIDEX_E2E_BROWSER_EMAIL,
      password: values.GRIDEX_E2E_BROWSER_PASSWORD,
      email_confirm: true,
      user_metadata: { gridex_e2e_ephemeral_run: 'gh-77-2' },
    })
    expect(createUser.headers.Authorization).toBe(`Bearer ${SERVICE_KEY}`)
    const membership = calls.find((call) => call.path === '/rest/v1/company_memberships')!
    expect(membership.body).toMatchObject({
      company_id: COMPANY, user_id: USER, membership_role: 'viewer', role_id: ROLE,
      role_key: 'executive_readonly', status: 'active', is_active: true,
    })
    const userRole = calls.find((call) => call.path === '/rest/v1/user_roles')!
    expect(userRole.body).toMatchObject({ user_id: USER, company_id: COMPANY, role_id: ROLE, status: 'active', is_active: true })
    const profile = calls.find((call) => call.path.startsWith('/rest/v1/user_profiles'))!
    expect(profile.body).toMatchObject({ id: USER, user_status: 'active' })
    expect(calls.some((call) => call.path.startsWith('/rest/v1/integration_api_clients'))).toBe(false)
  })

  it('creates a non-primary tenant_website key through the canonical receipt contract', async () => {
    const { env, envFile } = baseEnv('api_key')
    const { calls, fetchImpl } = fakeSupabase()
    const emitted: string[] = []
    await provision({ env, fetchImpl, emit: (line: string) => emitted.push(line), now: () => Date.parse('2026-12-06T00:00:00Z') })

    const values = envFileValues(envFile)
    const token = values.GRIDEX_E2E_K6_BEARER_TOKEN
    expect(token).toMatch(/^gdxp_[0-9a-f]{7}\.[A-Za-z0-9_-]{43}$/)
    expect(emitted).toContain(`::add-mask::${token}`)
    expect(values.GRIDEX_E2E_EPHEMERAL_API_CLIENT_ID).toBe(CLIENT)
    expect(values.GRIDEX_E2E_BROWSER_PASSWORD).toBeUndefined()

    const receipt = calls.find((call) => call.method === 'POST' && call.path.startsWith('/rest/v1/tenant_website_installation_receipts'))!
    expect(receipt.body).toMatchObject({
      company_id: COMPANY, environment: 'staging', profile_key: 'tenant_website', state: 'company_ready',
      allowed_origins: [ORIGIN], scopes: ['integration_context.read', 'website_contracts.read'], created_by: ACTOR,
    })
    const client = calls.find((call) => call.method === 'POST' && call.path.startsWith('/rest/v1/integration_api_clients'))!
    expect(client.body).toMatchObject({
      company_id: COMPANY, status: 'active', profile_key: 'tenant_website', launch_ready: false,
      key_prefix: token.slice(0, 12), secret_hash: createHash('sha256').update(token).digest('hex'),
      launch_blockers: [{ code: 'provisioning_preflight_pending' }], rate_limit_per_minute: 5000,
      expires_at: '2026-12-06T06:00:00.000Z',
      metadata: {
        primary: false, environment: 'staging', provisioning_receipt_id: RECEIPT,
        go_live_flow: 'canonical_tenant_website_v2', gridex_e2e_ephemeral_run: 'gh-77-2',
      },
    })
    expect(client.body.metadata.provisioning_idempotency_key).toBe(receipt.body.idempotency_key)
    expect(JSON.stringify(calls.map((call) => call.body ?? null))).not.toContain(token)

    const patches = calls.filter((call) => call.method === 'PATCH')
    expect(patches[0].path).toContain(`/rest/v1/tenant_website_installation_receipts?id=eq.${RECEIPT}&company_id=eq.${COMPANY}`)
    expect(patches[0].body).toEqual({ api_client_id: CLIENT, state: 'credential_created' })
    expect(patches[1].path).toContain(`id=eq.${CLIENT}&company_id=eq.${COMPANY}`)
    expect(patches[1].body).toEqual({ launch_ready: true, launch_blockers: [] })
  })

  it('keeps an existing published website contract and never republishes it', async () => {
    const { env } = baseEnv('api_key')
    const { calls, fetchImpl } = fakeSupabase()
    await provision({ env, fetchImpl, emit: () => {} })
    const feedCheck = calls.find((call) => call.path.startsWith('/rest/v1/public_contract_offers'))!
    expect(feedCheck.path).toContain(`company_id=eq.${COMPANY}`)
    expect(feedCheck.path).toContain('publication_status=eq.published')
    expect(feedCheck.path).toContain('website_enabled=is.true&website_cta_enabled=is.true')
    expect(calls.some((call) => call.path.startsWith('/rest/v1/rpc/'))).toBe(false)
    expect(calls.some((call) => call.path.startsWith('/rest/v1/contract_offers'))).toBe(false)
  })

  it('publishes the TEST company\'s internally published contract to the website through the canonical RPC', async () => {
    const { env } = baseEnv('api_key')
    let feedReads = 0
    const { calls, fetchImpl } = fakeSupabase({
      'GET /rest/v1/contract_offers': { json: [{ id: OFFER }] },
      'POST /rest/v1/rpc/gridex_publish_contract_channel': { json: { ok: true, changed: true, mode: 'published' } },
    })
    const wrapped = async (url: string, init: Init = { headers: {} }) => {
      if ((init.method ?? 'GET') === 'GET' && url.includes('/rest/v1/public_contract_offers')) {
        feedReads += 1
        return json(200, feedReads === 1 ? [] : [{ id: PUBLIC_OFFER }])
      }
      return fetchImpl(url, init)
    }
    const emitted: string[] = []
    await provision({ env, fetchImpl: wrapped, emit: (line: string) => emitted.push(line) })
    const offers = calls.find((call) => call.path.startsWith('/rest/v1/contract_offers'))!
    expect(offers.path).toContain(`company_id=eq.${COMPANY}&lifecycle_status=eq.published&status=eq.active`)
    expect(calls.some((call) => call.path.includes('gridex_publish_internal_contract_version'))).toBe(false)
    const publish = calls.find((call) => call.path === '/rest/v1/rpc/gridex_publish_contract_channel')!
    expect(publish.method).toBe('POST')
    expect(publish.body).toEqual({ p_company_id: COMPANY, p_offer_id: OFFER, p_channel: 'website', p_actor_user_id: ACTOR })
    // Published before the key exists, and only then is the key made launch-ready.
    const publishIndex = calls.indexOf(publish)
    const clientIndex = calls.findIndex((call) => call.method === 'POST' && call.path.startsWith('/rest/v1/integration_api_clients'))
    expect(publishIndex).toBeLessThan(clientIndex)
    expect(feedReads).toBe(2)
    expect(emitted.some((line) => line.includes('stable staging fixture'))).toBe(true)
    // Cleanup never unpublishes the stable fixture.
    const cleanupCalls = fakeSupabase()
    await cleanup({
      env: { ...env, GRIDEX_E2E_EPHEMERAL_API_CLIENT_ID: CLIENT }, fetchImpl: cleanupCalls.fetchImpl, log: () => {},
    })
    expect(cleanupCalls.calls.map((call) => call.path.split('?')[0])).toEqual(['/rest/v1/integration_api_clients'])
  })

  it('publishes the E2E-named draft internally first, then to the website', async () => {
    let offerReads = 0
    const draft = fakeSupabase({
      'POST /rest/v1/rpc/gridex_publish_internal_contract_version': { json: { ok: true } },
      'POST /rest/v1/rpc/gridex_publish_contract_channel': { json: { ok: true } },
    })
    let feedReads = 0
    const wrapped = async (url: string, init: Init = { headers: {} }) => {
      if ((init.method ?? 'GET') === 'GET' && url.includes('/rest/v1/public_contract_offers')) {
        feedReads += 1
        return json(200, feedReads === 1 ? [] : [{ id: PUBLIC_OFFER }])
      }
      if ((init.method ?? 'GET') === 'GET' && url.includes('/rest/v1/contract_offers')) {
        offerReads += 1
        draft.calls.push({ method: 'GET', path: url.slice(URL_BASE.length), body: undefined, headers: init.headers })
        return json(200, offerReads === 1 ? [] : [{ id: OFFER, lifecycle_status: 'draft' }])
      }
      return draft.fetchImpl(url, init)
    }
    await provision({ env: baseEnv('api_key').env, fetchImpl: wrapped, emit: () => {} })
    const reads = draft.calls.filter((call) => call.path.startsWith('/rest/v1/contract_offers'))
    expect(reads[1].path).toContain('lifecycle_status=eq.draft&name=ilike.*e2e*')
    const rpcs = draft.calls.filter((call) => call.path.startsWith('/rest/v1/rpc/'))
    expect(rpcs.map((call) => [call.path, call.body])).toEqual([
      ['/rest/v1/rpc/gridex_publish_internal_contract_version', { p_company_id: COMPANY, p_offer_id: OFFER, p_actor_user_id: ACTOR }],
      ['/rest/v1/rpc/gridex_publish_contract_channel', { p_company_id: COMPANY, p_offer_id: OFFER, p_channel: 'website', p_actor_user_id: ACTOR }],
    ])
  })

  it('fails clearly when the TEST company has no publishable contract or the publish gate refuses', async () => {
    const none = fakeSupabase({
      'GET /rest/v1/public_contract_offers': { json: [] },
      'GET /rest/v1/contract_offers': { json: [] },
    })
    await expect(provision({ env: baseEnv('api_key').env, fetchImpl: none.fetchImpl, emit: () => {} }))
      .rejects.toThrow('staging_company_has_no_published_contract')
    expect(none.calls.some((call) => call.path.startsWith('/rest/v1/integration_api_clients'))).toBe(false)

    const refused = fakeSupabase({
      'GET /rest/v1/public_contract_offers': { json: [] },
      'GET /rest/v1/contract_offers': { json: [{ id: OFFER }] },
      'POST /rest/v1/rpc/gridex_publish_contract_channel': {
        json: { ok: false, code: 'contract_channel_not_ready', blockers: [{ code: 'tenant_go_live_not_ready' }, { code: 'tenant_go_live_not_ready', message: 'x y' }] },
      },
    })
    await expect(provision({ env: baseEnv('api_key').env, fetchImpl: refused.fetchImpl, emit: () => {} }))
      .rejects.toThrow('staging_website_contract_publication_failed: gridex_publish_contract_channel: contract_channel_not_ready [tenant_go_live_not_ready]')
    expect(refused.calls.some((call) => call.path.startsWith('/rest/v1/tenant_website_installation_receipts'))).toBe(false)
  })

  it('surfaces the database readiness code and rolls back the half-provisioned key', async () => {
    const { env, envFile } = baseEnv('api_key')
    let launchAttempted = false
    const { calls, fetchImpl } = fakeSupabase()
    const wrapped = async (url: string, init: Init = { headers: {} }) => {
      const body = init.body ? JSON.parse(init.body) : undefined
      if (init.method === 'PATCH' && url.includes('/integration_api_clients') && body?.launch_ready === true) {
        launchAttempted = true
        return json(400, { code: 'P0001', message: 'TENANT_WEBSITE_PUBLIC_CONTRACT_FEED_NOT_READY', details: 'x' })
      }
      return fetchImpl(url, init)
    }
    await expect(provision({ env, fetchImpl: wrapped, emit: () => {} })).rejects.toThrow(
      /staging_supabase_request_failed: PATCH \/rest\/v1\/integration_api_clients returned HTTP 400 \(TENANT_WEBSITE_PUBLIC_CONTRACT_FEED_NOT_READY\)/,
    )
    expect(launchAttempted).toBe(true)
    expect(envFileValues(envFile).GRIDEX_E2E_K6_BEARER_TOKEN).toBeUndefined()
    const revoke = calls.find((call) => call.method === 'PATCH' && call.body?.status === 'revoked')!
    expect(revoke.path).toContain(`id=eq.${CLIENT}&company_id=eq.${COMPANY}&metadata->>gridex_e2e_ephemeral_run=eq.gh-77-2`)
  })

  it('mints the k6 key in GRIDEX_E2E_K6_COMPANY_ID when set, with the same TEST-company guard', async () => {
    const { env } = baseEnv('api_key')
    const { calls, fetchImpl } = fakeSupabase()
    await provision({ env: { ...env, GRIDEX_E2E_K6_COMPANY_ID: K6_COMPANY }, fetchImpl, emit: () => {} })
    const companyCheck = calls.find((call) => call.path.startsWith('/rest/v1/companies'))!
    expect(companyCheck.path).toContain(`id=eq.${K6_COMPANY}`)
    expect(calls.some((call) => call.path.startsWith('/rest/v1/companies') && call.path.includes(COMPANY))).toBe(false)
    const feedCheck = calls.find((call) => call.path.startsWith('/rest/v1/public_contract_offers'))!
    expect(feedCheck.path).toContain(`company_id=eq.${K6_COMPANY}`)
    const receipt = calls.find((call) => call.method === 'POST' && call.path.startsWith('/rest/v1/tenant_website_installation_receipts'))!
    const client = calls.find((call) => call.method === 'POST' && call.path.startsWith('/rest/v1/integration_api_clients'))!
    expect(receipt.body.company_id).toBe(K6_COMPANY)
    expect(client.body.company_id).toBe(K6_COMPANY)
    for (const patch of calls.filter((call) => call.method === 'PATCH')) {
      expect(patch.path).toContain(`company_id=eq.${K6_COMPANY}`)
    }

    const cleanupCalls = fakeSupabase()
    await cleanup({
      env: { ...env, GRIDEX_E2E_K6_COMPANY_ID: K6_COMPANY, GRIDEX_E2E_EPHEMERAL_API_CLIENT_ID: CLIENT },
      fetchImpl: cleanupCalls.fetchImpl, log: () => {},
    })
    expect(cleanupCalls.calls[0].path).toContain(`id=eq.${CLIENT}&company_id=eq.${K6_COMPANY}&`)
  })

  it('keeps the browser account in GRIDEX_E2E_REAL_COMPANY_ID even when a k6 company is set', async () => {
    const { env } = baseEnv('user')
    const { calls, fetchImpl } = fakeSupabase()
    await provision({ env: { ...env, GRIDEX_E2E_K6_COMPANY_ID: K6_COMPANY }, fetchImpl, emit: () => {} })
    expect(calls.some((call) => call.path.includes(K6_COMPANY) || JSON.stringify(call.body ?? {}).includes(K6_COMPANY))).toBe(false)
    expect(calls.find((call) => call.path === '/rest/v1/company_memberships')!.body.company_id).toBe(COMPANY)
  })

  it('refuses a k6 company that is not an active TEST tenant or not a uuid', async () => {
    const { env } = baseEnv('api_key')
    const prod = fakeSupabase({}, { operating_environment: 'production' })
    await expect(provision({ env: { ...env, GRIDEX_E2E_K6_COMPANY_ID: K6_COMPANY }, fetchImpl: prod.fetchImpl, emit: () => {} }))
      .rejects.toThrow('staging_company_not_test_environment')
    expect(prod.calls.some((call) => call.method !== 'GET')).toBe(false)
    const bad = fakeSupabase()
    await expect(provision({ env: { ...env, GRIDEX_E2E_K6_COMPANY_ID: 'tenant-a' }, fetchImpl: bad.fetchImpl, emit: () => {} }))
      .rejects.toThrow('staging_k6_company_id_invalid')
    expect(bad.calls).toHaveLength(0)
  })

  it('refuses a Supabase URL that is not the declared staging project', async () => {
    const { env } = baseEnv('user')
    const { calls, fetchImpl } = fakeSupabase()
    await expect(provision({
      env: { ...env, GRIDEX_E2E_SUPABASE_URL: 'https://productionprojectref0.supabase.co' }, fetchImpl, emit: () => {},
    })).rejects.toThrow('staging_supabase_url_not_staging_project')
    expect(calls).toHaveLength(0)
  })

  it('refuses a company that is not a TEST tenant', async () => {
    const { env } = baseEnv('user')
    const { calls, fetchImpl } = fakeSupabase({}, { operating_environment: 'production' })
    await expect(provision({ env, fetchImpl, emit: () => {} })).rejects.toThrow('staging_company_not_test_environment')
    expect(calls.some((call) => call.method !== 'GET')).toBe(false)
  })
})

describe('staging E2E ephemeral auth cleanup', () => {
  it('revokes only this run\'s key and deletes the user with its membership and role', async () => {
    const { env } = baseEnv('user,api_key')
    const { calls, fetchImpl } = fakeSupabase()
    await cleanup({
      env: { ...env, GRIDEX_E2E_EPHEMERAL_USER_ID: USER, GRIDEX_E2E_EPHEMERAL_API_CLIENT_ID: CLIENT },
      fetchImpl,
      log: () => {},
      now: () => Date.parse('2026-12-06T01:00:00Z'),
    })
    const revoke = calls.find((call) => call.method === 'PATCH')!
    expect(revoke.path).toBe(
      `/rest/v1/integration_api_clients?id=eq.${CLIENT}&company_id=eq.${COMPANY}` +
        '&metadata->>gridex_e2e_ephemeral_run=eq.gh-77-2&status=neq.revoked',
    )
    expect(revoke.body).toMatchObject({ status: 'revoked', revoked_at: '2026-12-06T01:00:00.000Z', launch_ready: false })
    expect(calls.filter((call) => call.method === 'DELETE').map((call) => call.path)).toEqual([
      `/rest/v1/user_roles?user_id=eq.${USER}&company_id=eq.${COMPANY}`,
      `/rest/v1/company_memberships?user_id=eq.${USER}&company_id=eq.${COMPANY}`,
      `/auth/v1/admin/users/${USER}`,
    ])
  })

  it('refuses to delete a user that this run did not create', async () => {
    const { env } = baseEnv('user')
    const { calls, fetchImpl } = fakeSupabase({
      [`GET /auth/v1/admin/users/${USER}`]: {
        json: { id: USER, email: 'operator@gridex.example', user_metadata: {} },
      },
    })
    await expect(cleanup({ env: { ...env, GRIDEX_E2E_EPHEMERAL_USER_ID: USER }, fetchImpl, log: () => {} }))
      .rejects.toThrow('ephemeral_user_identity_mismatch')
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false)
  })

  it('is idempotent when the user is already gone and nothing else was provisioned', async () => {
    const { env } = baseEnv('user')
    const { calls, fetchImpl } = fakeSupabase({ [`GET /auth/v1/admin/users/${USER}`]: { status: 404, json: {} } })
    await cleanup({ env: { ...env, GRIDEX_E2E_EPHEMERAL_USER_ID: USER }, fetchImpl, log: () => {} })
    expect(calls.map((call) => call.method)).toEqual(['GET'])
    // A job that stopped before provisioning needs neither credentials nor requests.
    const empty = fakeSupabase()
    await cleanup({ env: { GITHUB_RUN_ID: '77' }, fetchImpl: empty.fetchImpl, log: () => {} })
    expect(empty.calls).toHaveLength(0)
  })
})
