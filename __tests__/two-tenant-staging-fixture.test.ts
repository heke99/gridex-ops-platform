import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { provision, verifyBUser, checkBaseUrl } = require('../scripts/gridex-two-tenant-staging-fixture.cjs')

const URL_BASE = 'https://pqzxwhesganzwyhfmswt.supabase.co'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const CUSTOMER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const CONTRACT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const USER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON bodies are asserted structurally
type Call = { method: string; path: string; body: any }
type Handler = (call: Call) => { status: number; json?: unknown } | undefined

function fake(handler: Handler = () => undefined) {
  const calls: Call[] = []
  const fetchImpl = async (url: string, init: { method?: string; body?: string } = {}) => {
    expect(url.startsWith(URL_BASE + '/')).toBe(true)
    const call = { method: init.method ?? 'GET', path: url.slice(URL_BASE.length), body: init.body ? JSON.parse(init.body) : undefined }
    calls.push(call)
    const reply = handler(call) ?? { status: call.method === 'GET' ? 200 : 204, json: call.method === 'GET' ? [] : undefined }
    return new Response(reply.json === undefined ? null : JSON.stringify(reply.json), { status: reply.status, headers: { 'Content-Type': 'application/json' } })
  }
  return { calls, fetchImpl }
}

function env(extra: Record<string, string> = {}) {
  const file = join(mkdtempSync(join(tmpdir(), 'two-tenant-')), 'github_env')
  writeFileSync(file, '')
  return {
    file,
    env: {
      GRIDEX_E2E_SUPABASE_URL: URL_BASE,
      GRIDEX_E2E_STAGING_PROJECT_REF: 'pqzxwhesganzwyhfmswt',
      GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-key',
      GRIDEX_E2E_ACTOR_USER_ID: ACTOR,
      GITHUB_RUN_ID: '901',
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_ENV: file,
      ...extra,
    } as Record<string, string>,
  }
}

const values = (file: string) =>
  Object.fromEntries(readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line: string) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))

describe('two-tenant staging fixture', () => {
  it('refuses any Supabase URL or project ref that is not the staging project, before any request', async () => {
    for (const extra of <Record<string, string>[]>[
      { GRIDEX_E2E_SUPABASE_URL: 'https://abcdefghijabcdefghij.supabase.co' },
      { GRIDEX_E2E_SUPABASE_URL: 'https://pqzxwhesganzwyhfmswt.supabase.co.evil.test' },
      { GRIDEX_E2E_STAGING_PROJECT_REF: 'abcdefghijabcdefghij' },
    ]) {
      const { calls, fetchImpl } = fake()
      await expect(provision({ env: env(extra).env, fetchImpl, log: () => {} })).rejects.toThrow(/not_staging_project/)
      expect(calls).toHaveLength(0)
    }
  })

  type Store = { companies: Record<string, string>; customer: boolean; contract: boolean }
  const fixtureApi = (store: Store, extra: Handler = () => undefined) => fake((call) => {
    const route = `${call.method} ${call.path.split('?')[0]}`
    const hit = extra(call)
    if (hit) return hit
    if (route === 'GET /rest/v1/companies') {
      const marker = /two_tenant_assurance=eq\.([ab])/.exec(call.path)?.[1] ?? ''
      const id = store.companies[marker]
      return { status: 200, json: id ? [{ id, operating_environment: 'test', status: 'active', is_active: true }] : [] }
    }
    if (route === 'POST /rest/v1/companies') {
      const marker = call.body.metadata.two_tenant_assurance
      store.companies[marker] = marker === 'a' ? A : B
      return { status: 201, json: [{ id: store.companies[marker], operating_environment: 'test', status: 'active', is_active: true }] }
    }
    if (route === 'GET /rest/v1/customers') return { status: 200, json: store.customer ? [{ id: CUSTOMER, company_id: A, is_test_data: true }] : [] }
    if (route === 'POST /rest/v1/customers') { store.customer = true; return { status: 201, json: [{ id: CUSTOMER, company_id: A, is_test_data: true }] } }
    const contract = [{ id: CONTRACT, company_id: A, customer_id: CUSTOMER, status: 'draft' }]
    if (route === 'GET /rest/v1/customer_contracts') return { status: 200, json: store.contract ? contract : [] }
    if (route === 'POST /rest/v1/customer_contracts') { store.contract = true; return { status: 201, json: contract } }
    return undefined
  })
  const expectedEnv = {
    TWO_TENANT_E2E_A_COMPANY_ID: A,
    TWO_TENANT_FIXTURE_B_COMPANY_ID: B,
    TWO_TENANT_E2E_A_CUSTOMER_ID: CUSTOMER,
    TWO_TENANT_E2E_A_MARKER: 'TT-A-ASSURANCE',
    TWO_TENANT_E2E_A_CONTRACT_ID: CONTRACT,
  }

  it('creates the persistent fixture once when missing, then reuses it on the next run without writing', async () => {
    const store: Store = { companies: {}, customer: false, contract: false }
    const first = env()
    const created = fixtureApi(store)
    await provision({ env: first.env, fetchImpl: created.fetchImpl, log: () => {} })
    expect(values(first.file)).toEqual(expectedEnv)
    const posts = created.calls.filter((call) => call.method === 'POST')
    expect(posts.map((call) => call.path.split('?')[0])).toEqual([
      '/rest/v1/companies', '/rest/v1/companies', '/rest/v1/customers', '/rest/v1/customer_contracts',
    ])
    expect(posts[0].body).toMatchObject({ operating_environment: 'test', metadata: { two_tenant_assurance: 'a' } })
    expect(posts[1].body).toMatchObject({ operating_environment: 'test', metadata: { two_tenant_assurance: 'b' } })
    expect(posts[2].body).toMatchObject({ company_id: A, is_test_data: true, first_name: 'TT-A-ASSURANCE', source: 'two_tenant_e2e_test' })
    expect(posts[3].body).toMatchObject({ company_id: A, customer_id: CUSTOMER, status: 'draft' })
    // companies, customers and customer_contracts all have created_by/updated_by (supabase/schema.sql).
    for (const post of posts) expect(post.body).toMatchObject({ created_by: ACTOR, updated_by: ACTOR })

    const second = env({ GITHUB_RUN_ID: '902' })
    const reused = fixtureApi(store)
    await provision({ env: second.env, fetchImpl: reused.fetchImpl, log: () => {} })
    expect(values(second.file)).toEqual(expectedEnv)
    expect(reused.calls.every((call) => call.method === 'GET')).toBe(true)
  })

  it('refuses an ambiguous, non-TEST or inactive fixture company instead of guessing', async () => {
    const cases: [Handler, RegExp][] = [
      [(c) => c.method === 'GET' && c.path.startsWith('/rest/v1/companies')
        ? { status: 200, json: [{ id: A, operating_environment: 'test', status: 'active', is_active: true }, { id: B, operating_environment: 'test', status: 'active', is_active: true }] }
        : undefined, /two_tenant_company_a_ambiguous/],
      [(c) => c.method === 'GET' && c.path.startsWith('/rest/v1/companies')
        ? { status: 200, json: [{ id: A, operating_environment: 'production', status: 'active', is_active: true }] } : undefined,
        /two_tenant_company_not_test_environment/],
      [(c) => c.method === 'GET' && c.path.startsWith('/rest/v1/companies')
        ? { status: 200, json: [{ id: A, operating_environment: 'test', status: 'paused', is_active: true }] } : undefined,
        /two_tenant_company_not_active/],
    ]
    for (const [handler, error] of cases) {
      const api = fixtureApi({ companies: {}, customer: false, contract: false }, handler)
      await expect(provision({ env: env().env, fetchImpl: api.fetchImpl, log: () => {} })).rejects.toThrow(error)
      expect(api.calls.some((call) => call.method !== 'GET')).toBe(false)
    }
  })

  it('looks up every contract of the fixture customer and refuses more than one', async () => {
    const two = [
      { id: CONTRACT, company_id: A, customer_id: CUSTOMER, status: 'draft' },
      { id: USER, company_id: A, customer_id: CUSTOMER, status: 'draft' },
    ]
    const api = fixtureApi({ companies: { a: A, b: B }, customer: true, contract: false },
      (c) => c.method === 'GET' && c.path.startsWith('/rest/v1/customer_contracts') ? { status: 200, json: two } : undefined)
    await expect(provision({ env: env().env, fetchImpl: api.fetchImpl, log: () => {} })).rejects.toThrow('two_tenant_contract_ambiguous')
    const lookup = api.calls.find((call) => call.path.startsWith('/rest/v1/customer_contracts'))!
    expect(lookup.path).not.toMatch(/[?&]limit=/)
    expect(api.calls.some((call) => call.method !== 'GET')).toBe(false)
  })

  it('reuses an existing contract only while it is a draft', async () => {
    for (const status of ['signed', 'active', 'cancelled', 'pending_signature', '']) {
      const api = fixtureApi({ companies: { a: A, b: B }, customer: true, contract: false },
        (c) => c.method === 'GET' && c.path.startsWith('/rest/v1/customer_contracts')
          ? { status: 200, json: [{ id: CONTRACT, company_id: A, customer_id: CUSTOMER, status }] } : undefined)
      const run = env()
      await expect(provision({ env: run.env, fetchImpl: api.fetchImpl, log: () => {} })).rejects.toThrow('two_tenant_contract_not_draft')
      expect(api.calls.some((call) => call.method !== 'GET')).toBe(false)
      expect(values(run.file).TWO_TENANT_E2E_A_CONTRACT_ID).toBeUndefined()
    }
  })

  it('accepts only the exact https staging OPS host as base URL', () => {
    const ok = 'https://gridex-ops-platform-env-staging-div3rsa.vercel.app'
    expect(checkBaseUrl({ env: { TWO_TENANT_E2E_BASE_URL: ok }, log: () => {} })).toBe(ok)
    expect(checkBaseUrl({ env: { TWO_TENANT_E2E_BASE_URL: `${ok}/` }, log: () => {} })).toBe(ok)
    for (const bad of [
      '',
      'not a url',
      'http://gridex-ops-platform-env-staging-div3rsa.vercel.app',
      'https://gridex-ops-platform.vercel.app',
      'https://gridex-ops-platform-env-staging-div3rsa.vercel.app.evil.test',
      'https://evil.gridex-ops-platform-env-staging-div3rsa.vercel.app',
      'https://gridex-ops-platform-env-staging-div3rsa.vercel.app:8443',
      'https://user:pw@gridex-ops-platform-env-staging-div3rsa.vercel.app',
      'https://gridex-ops-platform-env-staging-div3rsa.vercel.app/login',
    ]) {
      expect(() => checkBaseUrl({ env: { TWO_TENANT_E2E_BASE_URL: bad }, log: () => {} })).toThrow('two_tenant_base_url_not_staging_host')
    }
  })

  it('never deletes anything', async () => {
    const api = fixtureApi({ companies: {}, customer: false, contract: false })
    await provision({ env: env().env, fetchImpl: api.fetchImpl, log: () => {} })
    expect(api.calls.some((call) => call.method === 'DELETE' || call.method === 'PATCH' || call.path.includes('/rpc/'))).toBe(false)
  })

  it('rejects a tenant B user with any admin_users row or a membership outside B', async () => {
    const ids = { GRIDEX_E2E_EPHEMERAL_USER_ID: USER, TWO_TENANT_FIXTURE_B_COMPANY_ID: B, TWO_TENANT_E2E_A_COMPANY_ID: A }
    const good = { status: 200, json: [{ company_id: B, membership_role: 'company_admin', status: 'active', is_active: true }] }
    const admin = fake((call) => call.path.startsWith('/rest/v1/admin_users') ? { status: 200, json: [{ id: 'x' }] } : undefined)
    await expect(verifyBUser({ env: env(ids).env, fetchImpl: admin.fetchImpl, log: () => {} })).rejects.toThrow('two_tenant_b_user_is_platform_admin')
    const inA = fake((call) => call.path.startsWith('/rest/v1/company_memberships')
      ? { status: 200, json: [{ ...good.json[0], company_id: A }] } : undefined)
    await expect(verifyBUser({ env: env(ids).env, fetchImpl: inA.fetchImpl, log: () => {} })).rejects.toThrow('two_tenant_b_user_membership_invalid')
    const ok = fake((call) => call.path.startsWith('/rest/v1/company_memberships') ? good
      : call.path.startsWith('/rest/v1/user_roles') ? { status: 200, json: [{ company_id: B }] } : undefined)
    await verifyBUser({ env: env(ids).env, fetchImpl: ok.fetchImpl, log: () => {} })
  })
})
