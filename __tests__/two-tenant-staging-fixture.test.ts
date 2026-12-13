import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { provision, verifyBUser, checkBaseUrl, ANCHOR_EMAIL } = require('../scripts/gridex-two-tenant-staging-fixture.cjs')

const URL_BASE = 'https://pqzxwhesganzwyhfmswt.supabase.co'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const CUSTOMER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const CUSTOMER_B = '44444444-4444-4444-8444-444444444444'
const CONTRACT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const USER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const ANCHOR = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const ROLE = '33333333-3333-4333-8333-333333333333'
const CONFIRMED = '2026-12-01T00:00:00Z'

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

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- auth users mirror the GoTrue JSON shape
  type AuthUser = Record<string, any>
  type Link = { user_id: string; company_id: string; membership_role?: string; role_id?: string; role?: string; status: string; is_active: boolean }
  type Store = {
    companies: Record<string, string>; customer: boolean; contract: boolean; customerB?: boolean
    users?: AuthUser[]; profiles?: Record<string, string>; memberships?: Link[]; userRoles?: Link[]; admins?: string[]
  }
  const eqParam = (path: string, key: string) => new RegExp(`[?&]${key}=eq\\.([0-9a-f-]+)`).exec(path)?.[1]
  const fixtureApi = (store: Store, extra: Handler = () => undefined) => {
    // B's customer starts out existing exactly when A's does, unless a test sets customerB explicitly.
    store.customerB ??= store.customer
    return fixtureApiFor(store, extra)
  }
  const fixtureApiFor = (store: Store, extra: Handler) => fake((call) => {
    const route = `${call.method} ${call.path.split('?')[0]}`
    const hit = extra(call)
    if (hit) return hit
    const users = (store.users ??= [])
    const profiles = (store.profiles ??= {})
    const memberships = (store.memberships ??= [])
    const userRoles = (store.userRoles ??= [])
    const admins = (store.admins ??= [])
    const userId = eqParam(call.path, 'user_id')
    if (route === 'GET /auth/v1/admin/users') return { status: 200, json: { users } }
    if (route === 'POST /auth/v1/admin/users') {
      const user = { id: ANCHOR, email: call.body.email, email_confirmed_at: CONFIRMED, banned_until: null,
        user_metadata: call.body.user_metadata, app_metadata: { provider: 'email', ...call.body.app_metadata } }
      users.push(user)
      return { status: 200, json: user }
    }
    const authId = /^\/auth\/v1\/admin\/users\/([0-9a-f-]+)$/.exec(call.path)?.[1]
    if (authId && call.method === 'GET') {
      const user = users.find((u) => u.id === authId)
      return user ? { status: 200, json: user } : { status: 404, json: { code: 'user_not_found' } }
    }
    if (authId && call.method === 'DELETE') { store.users = users.filter((u) => u.id !== authId); return { status: 200, json: {} } }
    if (route === 'GET /rest/v1/roles') return { status: 200, json: [{ id: ROLE, key: 'company_admin', scope: 'company', is_active: true }] }
    if (route === 'GET /rest/v1/admin_users') return { status: 200, json: admins.includes(userId ?? '') ? [{ id: 'admin-row' }] : [] }
    if (route === 'GET /rest/v1/user_profiles') {
      const id = eqParam(call.path, 'id') ?? ''
      return { status: 200, json: profiles[id] ? [{ id, user_status: profiles[id] }] : [] }
    }
    if (route === 'POST /rest/v1/user_profiles') { profiles[call.body.id] = call.body.user_status; return { status: 201 } }
    for (const [table, rows] of [['company_memberships', memberships], ['user_roles', userRoles]] as const) {
      if (route === `GET /rest/v1/${table}`) return { status: 200, json: rows.filter((row) => row.user_id === userId) }
      if (route === `POST /rest/v1/${table}`) { rows.push({ ...call.body }); return { status: 201 } }
      if (route === `DELETE /rest/v1/${table}`) {
        const companyId = eqParam(call.path, 'company_id')
        const kept = rows.filter((row) => !(row.user_id === userId && row.company_id === companyId))
        rows.splice(0, rows.length, ...kept)
        return { status: 204 }
      }
    }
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
    const companyOf = (call: Call) => call.method === 'POST' ? call.body.company_id : eqParam(call.path, 'company_id')
    if (route === 'GET /rest/v1/customers' && companyOf(call) === B) {
      return { status: 200, json: store.customerB ? [{ id: CUSTOMER_B, company_id: B, is_test_data: true }] : [] }
    }
    if (route === 'POST /rest/v1/customers' && companyOf(call) === B) { store.customerB = true; return { status: 201, json: [{ id: CUSTOMER_B, company_id: B, is_test_data: true }] } }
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
    TWO_TENANT_E2E_B_CUSTOMER_ID: CUSTOMER_B,
    TWO_TENANT_E2E_B_MARKER: 'TT-B-ASSURANCE',
  }

  it('creates the persistent fixture once when missing, then reuses it on the next run without writing', async () => {
    const store: Store = { companies: {}, customer: false, contract: false }
    const first = env()
    const created = fixtureApi(store)
    await provision({ env: first.env, fetchImpl: created.fetchImpl, log: () => {} })
    expect(values(first.file)).toEqual(expectedEnv)
    const posts = created.calls.filter((call) => call.method === 'POST')
    expect(posts.map((call) => call.path.split('?')[0])).toEqual([
      '/rest/v1/companies', '/rest/v1/companies', '/rest/v1/customers', '/rest/v1/customer_contracts', '/rest/v1/customers',
      '/auth/v1/admin/users', '/rest/v1/user_profiles', '/rest/v1/company_memberships', '/rest/v1/user_roles',
    ])
    expect(posts[0].body).toMatchObject({ operating_environment: 'test', metadata: { two_tenant_assurance: 'a' } })
    expect(posts[1].body).toMatchObject({ operating_environment: 'test', metadata: { two_tenant_assurance: 'b' } })
    expect(posts[2].body).toMatchObject({ company_id: A, is_test_data: true, first_name: 'TT-A-ASSURANCE', source: 'two_tenant_e2e_test' })
    expect(posts[3].body).toMatchObject({ company_id: A, customer_id: CUSTOMER, status: 'draft' })
    // companies, customers and customer_contracts all have created_by/updated_by (supabase/schema.sql).
    expect(posts[4].body).toMatchObject({ company_id: B, is_test_data: true, first_name: 'TT-B-ASSURANCE', source: 'two_tenant_e2e_test' })
    for (const post of posts.slice(0, 5)) expect(post.body).toMatchObject({ created_by: ACTOR, updated_by: ACTOR })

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

  it('refuses an ambiguous or out-of-scope tenant B test customer instead of guessing', async () => {
    const isBLookup = (c: Call) => c.method === 'GET' && c.path.startsWith('/rest/v1/customers') && eqParam(c.path, 'company_id') === B
    const cases: [Handler, RegExp][] = [
      [(c) => isBLookup(c) ? { status: 200, json: [{ id: CUSTOMER_B, company_id: B, is_test_data: true }, { id: USER, company_id: B, is_test_data: true }] } : undefined,
        /two_tenant_customer_b_ambiguous/],
      [(c) => isBLookup(c) ? { status: 200, json: [{ id: CUSTOMER_B, company_id: A, is_test_data: true }] } : undefined, /two_tenant_customer_b_scope_invalid/],
      [(c) => isBLookup(c) ? { status: 200, json: [{ id: CUSTOMER_B, company_id: B, is_test_data: false }] } : undefined, /two_tenant_customer_b_scope_invalid/],
      [(c) => isBLookup(c) ? { status: 200, json: [{ id: CUSTOMER, company_id: B, is_test_data: true }] } : undefined, /two_tenant_customers_not_distinct/],
    ]
    for (const [handler, error] of cases) {
      const api = fixtureApi({ companies: { a: A, b: B }, customer: true, contract: true }, handler)
      await expect(provision({ env: env().env, fetchImpl: api.fetchImpl, log: () => {} })).rejects.toThrow(error)
      const lookup = api.calls.find(isBLookup)!
      expect(lookup.path).toContain('first_name=eq.TT-B-ASSURANCE')
      expect(api.calls.some((call) => call.path.startsWith('/auth/v1/admin/users') && call.method !== 'GET')).toBe(false)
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

  const anchorUser = (overrides: AuthUser = {}): AuthUser => ({
    id: ANCHOR, email: ANCHOR_EMAIL, email_confirmed_at: CONFIRMED, banned_until: null,
    user_metadata: { two_tenant_assurance: 'anchor' }, app_metadata: { provider: 'email', two_tenant_assurance: 'anchor' }, ...overrides,
  })
  const anchorStore = (extra: Partial<Store> = {}): Store => ({
    companies: { a: A, b: B }, customer: true, contract: true,
    users: [anchorUser()], profiles: { [ANCHOR]: 'active' },
    memberships: [{ user_id: ANCHOR, company_id: B, membership_role: 'company_admin', status: 'active', is_active: true }],
    userRoles: [{ user_id: ANCHOR, company_id: B, role_id: ROLE, role: 'company_admin', status: 'active', is_active: true }],
    ...extra,
  })

  it('creates the anchor company_admin of B once (functioning, never printed) and reuses it on later runs', async () => {
    const store: Store = { companies: { a: A, b: B }, customer: true, contract: true }
    const logs: string[] = []
    const first = env()
    const created = fixtureApi(store)
    const result = await provision({ env: first.env, fetchImpl: created.fetchImpl, log: (line: string) => logs.push(line) })
    expect(result.anchorId).toBe(ANCHOR)
    const authPost = created.calls.find((call) => call.method === 'POST' && call.path === '/auth/v1/admin/users')!
    expect(authPost.body).toMatchObject({
      email: 'two-tenant-b-anchor@example.invalid',
      email_confirm: true,
      user_metadata: { two_tenant_assurance: 'anchor' },
      app_metadata: { two_tenant_assurance: 'anchor' },
    })
    const password = authPost.body.password as string
    expect(password.length).toBeGreaterThan(20)
    // The password is neither logged nor exported, and the anchor id is not exported either.
    expect(logs.join('\n')).not.toContain(password)
    expect(readFileSync(first.file, 'utf8')).not.toContain(password)
    expect(values(first.file)).toEqual(expectedEnv)
    expect(logs.join('\n')).not.toContain(ANCHOR_EMAIL)
    // Functioning admin per guard_last_functioning_tenant_admin: confirmed email, active profile, active company_admin.
    expect(store.profiles).toEqual({ [ANCHOR]: 'active' })
    expect(store.memberships).toEqual([expect.objectContaining({
      user_id: ANCHOR, company_id: B, membership_role: 'company_admin', role_id: ROLE, role_key: 'company_admin', status: 'active', is_active: true,
    })])
    expect(store.userRoles).toEqual([{ user_id: ANCHOR, company_id: B, role_id: ROLE, role: 'company_admin', status: 'active', is_active: true }])

    const second = env({ GITHUB_RUN_ID: '902' })
    const reused = fixtureApi(store)
    await provision({ env: second.env, fetchImpl: reused.fetchImpl, log: () => {} })
    expect(reused.calls.every((call) => call.method === 'GET')).toBe(true)
    expect(store.users).toHaveLength(1)
  })

  it('never makes the anchor a platform admin and refuses an anchor that is one', async () => {
    const api = fixtureApi({ companies: { a: A, b: B }, customer: true, contract: true })
    await provision({ env: env().env, fetchImpl: api.fetchImpl, log: () => {} })
    expect(api.calls.some((call) => call.path.startsWith('/rest/v1/admin_users') && call.method !== 'GET')).toBe(false)
    expect(api.calls.some((call) => call.path.startsWith('/rest/v1/admin_users?select=id&user_id=eq.' + ANCHOR))).toBe(true)
    const rolesPost = api.calls.find((call) => call.method === 'POST' && call.path.startsWith('/rest/v1/user_roles'))!
    expect(rolesPost.body.company_id).toBe(B)

    const admin = fixtureApi(anchorStore({ admins: [ANCHOR] }))
    await expect(provision({ env: env().env, fetchImpl: admin.fetchImpl, log: () => {} })).rejects.toThrow('two_tenant_anchor_is_platform_admin')
    expect(admin.calls.some((call) => call.method !== 'GET')).toBe(false)
  })

  it('refuses an ambiguous, mismatched, non-functioning or misplaced anchor instead of guessing', async () => {
    const cases: [Partial<Store>, RegExp][] = [
      [{ users: [anchorUser(), anchorUser({ id: USER, email: 'someone@example.invalid' })] }, /two_tenant_anchor_ambiguous/],
      [{ users: [anchorUser({ app_metadata: { provider: 'email' } })] }, /two_tenant_anchor_marker_mismatch/],
      [{ users: [anchorUser({ email: 'other@example.invalid' })] }, /two_tenant_anchor_marker_mismatch/],
      [{ users: [anchorUser({ email_confirmed_at: null })] }, /two_tenant_anchor_not_functioning/],
      [{ users: [anchorUser({ banned_until: '2999-01-01T00:00:00Z' })] }, /two_tenant_anchor_not_functioning/],
      [{ profiles: { [ANCHOR]: 'disabled' } }, /two_tenant_anchor_profile_not_active/],
      [{ memberships: [{ user_id: ANCHOR, company_id: A, membership_role: 'company_admin', status: 'active', is_active: true }] },
        /two_tenant_anchor_membership_invalid/],
      [{ userRoles: [{ user_id: ANCHOR, company_id: A, role_id: ROLE, role: 'company_admin', status: 'active', is_active: true }] },
        /two_tenant_anchor_roles_outside_company_b/],
    ]
    for (const [extra, error] of cases) {
      const api = fixtureApi(anchorStore(extra))
      await expect(provision({ env: env().env, fetchImpl: api.fetchImpl, log: () => {} })).rejects.toThrow(error)
      expect(api.calls.some((call) => call.method !== 'GET')).toBe(false)
    }
  })

  const ephemeral = (id: string, marker: string | undefined, email = `e2e-800-1-${id.slice(0, 6)}@example.invalid`): AuthUser => ({
    id, email, email_confirmed_at: CONFIRMED, user_metadata: marker ? { gridex_e2e_ephemeral_run: marker } : {},
  })
  const inB = (id: string, role = 'company_admin'): Link => ({ user_id: id, company_id: B, membership_role: role, status: 'active', is_active: true })

  it('sweeps only stale ephemeral B-only users, never the anchor, the current run user or users with access elsewhere', async () => {
    const STALE = '10000000-0000-4000-8000-000000000001'
    const CURRENT_MARKER = '10000000-0000-4000-8000-000000000002'
    const CURRENT_ENV = '10000000-0000-4000-8000-000000000003'
    const ELSEWHERE = '10000000-0000-4000-8000-000000000004'
    const ROLE_ELSEWHERE = '10000000-0000-4000-8000-000000000005'
    const PLATFORM = '10000000-0000-4000-8000-000000000006'
    const NO_MARKER = '10000000-0000-4000-8000-000000000007'
    const OTHER_EMAIL = '10000000-0000-4000-8000-000000000008'
    const NO_MEMBERSHIP = '10000000-0000-4000-8000-000000000009'
    const base = anchorStore()
    const store = anchorStore({
      users: [
        ...base.users!,
        ephemeral(STALE, 'gh-800-1'),
        ephemeral(CURRENT_MARKER, 'gh-901-1', `e2e-901-1-abcdef@example.invalid`),
        ephemeral(CURRENT_ENV, 'gh-800-2'),
        ephemeral(ELSEWHERE, 'gh-800-1'),
        ephemeral(ROLE_ELSEWHERE, 'gh-800-1'),
        ephemeral(PLATFORM, 'gh-800-1'),
        ephemeral(NO_MARKER, undefined),
        ephemeral(OTHER_EMAIL, 'gh-800-1', 'staff@example.invalid'),
        ephemeral(NO_MEMBERSHIP, 'gh-800-1'),
      ],
      memberships: [
        ...base.memberships!,
        inB(STALE), inB(CURRENT_MARKER), inB(CURRENT_ENV), inB(ELSEWHERE), { ...inB(ELSEWHERE), company_id: A },
        inB(ROLE_ELSEWHERE), inB(PLATFORM), inB(NO_MARKER), inB(OTHER_EMAIL),
      ],
      userRoles: [
        ...base.userRoles!,
        { ...inB(STALE), role_id: ROLE, role: 'company_admin' },
        { ...inB(ROLE_ELSEWHERE), company_id: A, role_id: ROLE, role: 'company_admin' },
      ],
      admins: [PLATFORM],
    })
    const logs: string[] = []
    const api = fixtureApi(store)
    const result = await provision({ env: env({ GRIDEX_E2E_EPHEMERAL_USER_ID: CURRENT_ENV }).env, fetchImpl: api.fetchImpl, log: (line: string) => logs.push(line) })

    expect(result.sweep).toEqual({ candidates: 5, deleted: 1, skipped: 4, failed: 0 })
    expect(store.users!.map((u) => u.id).sort()).toEqual(
      [ANCHOR, CURRENT_MARKER, CURRENT_ENV, ELSEWHERE, ROLE_ELSEWHERE, PLATFORM, NO_MARKER, OTHER_EMAIL, NO_MEMBERSHIP].sort())
    expect(store.memberships!.some((row) => row.user_id === STALE)).toBe(false)
    expect(store.memberships!.filter((row) => row.user_id === ANCHOR)).toHaveLength(1)
    expect(store.memberships!.filter((row) => row.user_id === ELSEWHERE)).toHaveLength(2)
    expect(store.userRoles!.some((row) => row.user_id === STALE)).toBe(false)

    // Same order as the ephemeral cleanup, each delete bound to company B; only the stale user is touched.
    const deletes = api.calls.filter((call) => call.method === 'DELETE')
    expect(deletes.map((call) => call.path)).toEqual([
      `/rest/v1/user_roles?user_id=eq.${STALE}&company_id=eq.${B}`,
      `/rest/v1/company_memberships?user_id=eq.${STALE}&company_id=eq.${B}`,
      `/auth/v1/admin/users/${STALE}`,
    ])
    // The anchor was ensured before anything was deleted.
    const firstDelete = api.calls.indexOf(deletes[0])
    expect(api.calls.findIndex((call) => call.path.startsWith(`/rest/v1/user_roles?select=company_id,role_id`))).toBeLessThan(firstDelete)
    // Counts only: no email or id is logged.
    const output = logs.join('\n')
    expect(output).toContain('5 candidate(s), 1 deleted, 4 skipped, 0 failed')
    for (const user of store.users!) {
      expect(output).not.toContain(user.id)
      expect(output).not.toContain(user.email)
    }
    expect(output).not.toContain(STALE)
  })

  it('fails the sweep with counts only when a stale user cannot be removed', async () => {
    const STALE = '10000000-0000-4000-8000-000000000001'
    const base = anchorStore()
    const store = anchorStore({ users: [...base.users!, ephemeral(STALE, 'gh-800-1')], memberships: [...base.memberships!, inB(STALE)] })
    const api = fixtureApi(store, (call) => call.method === 'DELETE' && call.path.startsWith('/rest/v1/company_memberships')
      ? { status: 400, json: { message: 'last_functioning_admin_cannot_be_removed_or_downgraded' } } : undefined)
    const failure = provision({ env: env().env, fetchImpl: api.fetchImpl, log: () => {} })
    await expect(failure).rejects.toThrow('two_tenant_stale_sweep_failed: 1 of 1')
    await failure.catch((error: Error) => expect(error.message).not.toContain(STALE))
    expect(api.calls.some((call) => call.method === 'DELETE' && call.path.startsWith('/auth/'))).toBe(false)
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

  it('never deletes fixture data (nothing is deleted when no stale ephemeral user exists)', async () => {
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
