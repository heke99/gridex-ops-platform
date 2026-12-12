import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { provision } = require('../scripts/gridex-staging-e2e-ephemeral-auth.cjs')

const REF = 'pqzxwhesganzwyhfmswt'
const URL_BASE = `https://${REF}.supabase.co`
const COMPANY = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const USER = '33333333-3333-4333-8333-333333333333'
const ROLE = '44444444-4444-4444-8444-444444444444'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON request bodies are asserted structurally
type Call = { method: string; path: string; body: any }

function fakeSupabase() {
  const calls: Call[] = []
  const fetchImpl = async (url: string, init: { method?: string; body?: string } = {}) => {
    const path = url.slice(URL_BASE.length)
    const method = init.method ?? 'GET'
    const body = init.body === undefined ? undefined : JSON.parse(init.body)
    calls.push({ method, path, body })
    const reply = (status: number, json?: unknown) =>
      new Response(json === undefined ? null : JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } })
    const route = `${method} ${path.split('?')[0]}`
    if (route === 'GET /rest/v1/companies') {
      return reply(200, [{ id: COMPANY, status: 'active', is_active: true, operating_environment: 'test' }])
    }
    if (route === 'GET /rest/v1/roles') {
      const key = new URLSearchParams(path.split('?')[1]).get('key')?.replace(/^eq\./, '')
      return reply(200, [{ id: ROLE, key, scope: 'company', is_active: true }])
    }
    if (route === 'POST /auth/v1/admin/users') return reply(200, { id: USER, email: body.email })
    return reply(method === 'POST' ? 201 : 204)
  }
  return { calls, fetchImpl }
}

function env(role?: string, kinds = 'user') {
  const dir = mkdtempSync(join(tmpdir(), 'gridex-ephemeral-role-'))
  const envFile = join(dir, 'github_env')
  writeFileSync(envFile, '')
  return {
    GRIDEX_E2E_STAGING_PROJECT_REF: REF,
    GRIDEX_E2E_SUPABASE_URL: URL_BASE,
    GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-key',
    GRIDEX_E2E_REAL_COMPANY_ID: COMPANY,
    GRIDEX_E2E_ACTOR_USER_ID: ACTOR,
    GITHUB_RUN_ID: '77',
    GITHUB_RUN_ATTEMPT: '2',
    GITHUB_ENV: envFile,
    GRIDEX_E2E_EPHEMERAL_KINDS: kinds,
    ...(role === undefined ? {} : { GRIDEX_E2E_EPHEMERAL_ROLE: role }),
  }
}

function grants(calls: Call[]) {
  return {
    roleLookup: calls.find((call) => call.path.startsWith('/rest/v1/roles'))!.path,
    membership: calls.find((call) => call.path === '/rest/v1/company_memberships')!.body,
    userRole: calls.find((call) => call.path === '/rest/v1/user_roles')!.body,
  }
}

describe('staging E2E ephemeral auth role option', () => {
  it('keeps executive_readonly/viewer when the role option is unset or empty', async () => {
    for (const role of [undefined, '', '  ']) {
      const { calls, fetchImpl } = fakeSupabase()
      await provision({ env: env(role), fetchImpl, emit: () => {} })
      const { roleLookup, membership, userRole } = grants(calls)
      expect(roleLookup).toContain('key=eq.executive_readonly')
      expect(membership).toMatchObject({ membership_role: 'viewer', role_key: 'executive_readonly', role_id: ROLE, company_id: COMPANY })
      expect(userRole).toMatchObject({ role: 'executive_readonly', role_id: ROLE, company_id: COMPANY })
    }
  })

  it('grants company_admin in the configured TEST company only when asked', async () => {
    const { calls, fetchImpl } = fakeSupabase()
    await provision({ env: env('company_admin'), fetchImpl, emit: () => {} })
    const { roleLookup, membership, userRole } = grants(calls)
    expect(roleLookup).toContain('key=eq.company_admin')
    expect(membership).toMatchObject({ membership_role: 'company_admin', role_key: 'company_admin', company_id: COMPANY, user_id: USER })
    expect(userRole).toMatchObject({ role: 'company_admin', company_id: COMPANY, user_id: USER })
    // Never a platform grant.
    expect(calls.some((call) => call.path.startsWith('/rest/v1/admin_users'))).toBe(false)
  })

  it('refuses any other role before touching staging', async () => {
    for (const role of ['super_admin', 'platform_admin', 'owner', 'company_admin ; drop']) {
      const { calls, fetchImpl } = fakeSupabase()
      await expect(provision({ env: env(role), fetchImpl, emit: () => {} })).rejects.toThrow('ephemeral_role_invalid')
      expect(calls).toHaveLength(0)
    }
  })

  it('does not parse the role option for api_key-only runs', async () => {
    const { calls, fetchImpl } = fakeSupabase()
    const outcome = await provision({ env: env('super_admin', 'api_key'), fetchImpl, emit: () => {} })
      .then(() => null, (error: Error) => error)
    // The fake does not model the api_key flow; whatever happens, it is not a role refusal.
    expect(String(outcome?.message ?? '')).not.toContain('ephemeral_role_invalid')
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.some((call) => call.path.startsWith('/rest/v1/roles') || call.path === '/rest/v1/company_memberships')).toBe(false)
  })
})
