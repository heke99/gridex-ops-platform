import { readFileSync } from 'node:fs'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PGlite } from '@electric-sql/pglite'
import { SYSTEM_ACCOUNT_USER_IDS } from '@/lib/auth/systemAccounts'
import PlatformUsagePage from '@/app/admin/platform/usage/page'
import { listTenantUsageStats } from '@/lib/tenant/usageStats'

const companyA = '11111111-1111-4111-8111-111111111111'
const companyB = '22222222-2222-4222-8222-222222222222'
const otherCompany = '33333333-3333-4333-8333-333333333333'
const firstUser = '44444444-4444-4444-8444-444444444444'
const secondUser = '55555555-5555-4555-8555-555555555555'
const cacheKey = 'tenant-usage-stats'
const db = new PGlite()

const ports = vi.hoisted(() => ({
  visible: [] as string[],
  requests: [] as Array<{ table: string; params: URLSearchParams; method: string }>,
  overrides: new Map<string, string | null>(),
  responseRows: new Map<string, unknown>(),
  errors: new Map<string, { status: number; code: string; message: string }>(),
  cached: new Map<string, Promise<unknown>>(),
  cacheOptions: [] as Array<{ keys: string[]; revalidate: number; tags: string[] }>,
  admin: vi.fn(),
}))

vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: ports.admin }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('next/cache', () => ({
  unstable_cache: (reader: () => Promise<unknown>, keys: string[], options: { revalidate: number; tags: string[] }) => {
    ports.cacheOptions.push({ keys, ...options })
    return () => {
      const key = keys.join(':')
      if (!ports.cached.has(key)) ports.cached.set(key, reader())
      return ports.cached.get(key)
    }
  },
}))

vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:1', 'synthetic-test-local', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input))
        const table = url.pathname.split('/').at(-1)!
        const method = init?.method ?? 'GET'
        const params = url.searchParams
        ports.requests.push({table, method, params})
        // Provet gäller läsningen bolag för bolag. Den samlade räkningen prövas i platform-company-counts-sql.
        if (table === 'gridex_platform_company_counts_v1') return new Response(JSON.stringify({ code: 'PGRST202', message: 'function not found' }), { status: 404, headers: { 'content-type': 'application/json' } })
        if (table === 'gridex_customer_portfolio_active_counts') return Response.json([])
        if (table === 'companies') return Response.json(ports.visible.map(id => ({id, name: 'Syntetiskt bolag', status: 'active'})))
        if (table !== 'company_memberships') {
          return method === 'HEAD' ? new Response(null, {headers: {'content-range': '*/0'}}) : Response.json([])
        }

        const companyFilter = params.get('company_id')
        const statusFilter = params.get('status')
        const userFilter = params.get('user_id')
        if (!companyFilter?.startsWith('eq.')) throw new Error('Missing synthetic company scope')
        if (userFilter && !userFilter.startsWith('not.in.(')) throw new Error('Unexpected synthetic exclusion')
        if (statusFilter && statusFilter !== 'eq.active') throw new Error('Unexpected synthetic status')
        const overrideKey = companyFilter + ':' + (statusFilter ?? 'all')
        const injectedError = ports.errors.get(overrideKey)
        if (injectedError) {
          const { status, ...body } = injectedError
          return method === 'HEAD' ? new Response(null, { status }) : Response.json(body, { status })
        }
        try {
          const result = await db.query<{id: string; total: number}>(
            'SELECT id, (count(*) OVER())::int AS total FROM company_memberships ' +
            'WHERE company_id=$1 AND NOT (user_id = ANY($2::uuid[])) ' +
            (statusFilter ? 'AND status=$3 ' : '') + 'LIMIT 1',
            [companyFilter.slice(3), userFilter?.slice(8, -1).split(',') ?? [], ...(statusFilter ? [statusFilter.slice(3)] : [])]
          )
          const count = ports.overrides.has(overrideKey) ? ports.overrides.get(overrideKey) : String(result.rows[0]?.total ?? 0)
          const headers = new Headers()
          if (count != null) headers.set('content-range', '*/' + count)
          return method === 'HEAD'
            ? new Response(null, {headers})
            : Response.json(ports.responseRows.get(overrideKey) ?? result.rows.map(({id}) => ({id})), {headers})
        } catch (error) {
          const code = (error as {code?: string}).code
          if (code !== '42P01' && code !== '42703') throw error
          const status = code === '42P01' ? 404 : 400
          return method === 'HEAD'
            ? new Response(null, {status})
            : Response.json({code, message: 'synthetic schema unavailable'}, {status})
        }
      }},
    }),
  }
})

const ddl = readFileSync('supabase/schema.sql', 'utf8').match(/^CREATE TABLE public\.company_memberships \([\s\S]*?^\);/m)
if (!ddl) throw new Error('company_memberships schema missing')
const membershipDdl = ddl[0]

beforeEach(async () => {
  ports.visible = [companyA]
  ports.requests.length = 0
  ports.overrides.clear()
  ports.responseRows.clear()
  ports.errors.clear()
  ports.cached.clear()
  ports.admin.mockReset().mockResolvedValue({email: 'synthetic@example.invalid'})
  await db.exec('DROP TABLE IF EXISTS company_memberships')
  await db.exec(membershipDdl)
})

afterAll(async () => db.close())

async function membership(company: string, user: string, status: string) {
  await db.query('INSERT INTO company_memberships (company_id,user_id,status) VALUES ($1,$2,$3)', [company,user,status])
}

async function view() {
  return renderToStaticMarkup(await PlatformUsagePage())
}

function card(html: string, label: RegExp) {
  return html.match(new RegExp('>' + label.source + '</div><div class="[^"]*">([^<]*)</div>'))?.[1]
}

const activeCard = /Aktiva (?:medlemskap|användare)/
const totalCard = /Totala medlemskap/

it('renders a verified zero active memberships without substituting the nonzero total', async () => {
  await membership(companyA, firstUser, 'suspended')
  await membership(companyA, secondUser, 'disabled')
  expect((await listTenantUsageStats())[0]).toMatchObject({activeUsers:0, users:2})
  const html = await view()
  expect(card(html, activeCard)).toBe('0')
  expect(card(html, totalCard)).toBe('2')
})

it('shows positive active and total metrics and excludes both system and unlisted company memberships', async () => {
  await membership(companyA, firstUser, 'active')
  await membership(companyA, secondUser, 'suspended')
  expect(SYSTEM_ACCOUNT_USER_IDS.length).toBeGreaterThan(0)
  for (const id of SYSTEM_ACCOUNT_USER_IDS) await membership(companyA, id, 'active')
  await membership(otherCompany, firstUser, 'active')
  expect((await listTenantUsageStats())[0]).toMatchObject({activeUsers:1, users:2})
  const html = await view()
  expect(card(html, activeCard)).toBe('1')
  expect(card(html, totalCard)).toBe('2')
  const queries = ports.requests.filter(row => row.table === 'company_memberships')
  expect(queries).toHaveLength(2)
  expect(queries.every(query => query.method === 'GET' && query.params.get('limit') === '1')).toBe(true)
  expect(queries.every(query => query.params.get('company_id') === 'eq.' + companyA)).toBe(true)
  expect(queries.every(query => query.params.get('user_id') === 'not.in.(' + SYSTEM_ACCOUNT_USER_IDS.join(',') + ')')).toBe(true)
})

it('shows verified zero for a company with no memberships', async () => {
  const html = await view()
  expect(card(html, activeCard)).toBe('0')
  expect(card(html, totalCard)).toBe('0')
})

it('shows zero for an empty company list and makes no membership query', async () => {
  ports.visible = []
  const html = await view()
  expect(card(html, activeCard)).toBe('0')
  expect(card(html, totalCard)).toBe('0')
  expect(ports.requests.some(row => row.table === 'company_memberships')).toBe(false)
})

it('shows unavailable when the actual membership relation is missing', async () => {
  await db.exec('DROP TABLE company_memberships')
  expect((await listTenantUsageStats())[0]).toMatchObject({activeUsers:0, users:0})
  const html = await view()
  expect(card(html, activeCard)).toBe('Saknas')
  expect(card(html, totalCard)).toBe('Saknas')
  expect(html).toContain('Ofullständigt underlag')
})

it('preserves the available total when the membership status column is missing', async () => {
  await membership(companyA, firstUser, 'active')
  await db.exec('ALTER TABLE company_memberships DROP COLUMN status')
  const html = await view()
  expect(card(html, activeCard)).toBe('Saknas')
  expect(html).toContain('Ofullständigt underlag')
  expect(card(html, totalCard)).toBe('1')
})

it('shows the available total but no partial active sum when one company has no exact active count', async () => {
  ports.visible = [companyA, companyB]
  await membership(companyA, firstUser, 'active')
  await membership(companyB, secondUser, 'suspended')
  ports.overrides.set('eq.' + companyB + ':eq.active', null)
  const html = await view()
  expect(card(html, activeCard)).toBe('Saknas')
  expect(html).toContain('Ofullständigt underlag')
  expect(card(html, totalCard)).toBe('2')
})

it('preserves cache configuration and reports prior cache rows without count coverage as unavailable', async () => {
  await membership(companyA, firstUser, 'active')
  const cachedRows = (await listTenantUsageStats()).map(row => Object.fromEntries(
    Object.entries(row).filter(([key]) => key !== 'membershipCounts')
  ))
  ports.requests.length = 0
  ports.cached.set(cacheKey, Promise.resolve(JSON.parse(JSON.stringify(cachedRows))))
  const html = await view()
  expect(card(html, activeCard)).toBe('Saknas')
  expect(card(html, totalCard)).toBe('Saknas')
  expect(html).toContain('Ofullständigt underlag')
  expect(ports.requests).toEqual([])
  expect(ports.cacheOptions).toContainEqual({keys: ['tenant-usage-stats'], revalidate: 300, tags: ['tenant-usage']})
})

it('preserves the original schema service error instead of marking the metric unavailable', async () => {
  ports.errors.set('eq.' + companyA + ':eq.active', {
    status: 503, code: 'PGRST002', message: 'Could not query the schema cache.',
  })
  const failure = await PlatformUsagePage().then(() => null, (error: unknown) => error)
  const baseline = process.env.PROD332_LAYER === 'base'
  expect(failure).toMatchObject(baseline ? {} : { code: 'PGRST002' })
}, 20_000)

it('treats a coded missing schema-cache table as unavailable without affecting the other count', async () => {
  await membership(companyA, firstUser, 'active')
  ports.errors.set('eq.' + companyA + ':eq.active', {
    status: 404, code: 'PGRST205', message: 'synthetic table unavailable',
  })
  const html = await view()
  expect(card(html, activeCard)).toBe('Saknas')
  expect(card(html, totalCard)).toBe('1')
})

it('does not certify zero if the bounded GET returns a matching membership', async () => {
  await membership(companyA, firstUser, 'active')
  ports.overrides.set('eq.' + companyA + ':eq.active', '0')
  const html = await view()
  expect(card(html, activeCard)).toBe('Saknas')
  expect(card(html, totalCard)).toBe('1')
})

it('does not certify a positive count if the bounded GET returns no matching membership', async () => {
  await membership(companyA, firstUser, 'suspended')
  ports.overrides.set('eq.' + companyA + ':eq.active', '1')
  const html = await view()
  expect(card(html, activeCard)).toBe('Saknas')
  expect(card(html, totalCard)).toBe('1')
})

it.each([
  ['object instead of an array', {id: firstUser}],
  ['missing ID', [{}]],
  ['empty ID', [{id: ''}]],
  ['more than one row', [{id: firstUser}, {id: secondUser}]],
])('does not certify a positive count when the bounded GET response contains %s', async (_case, rows) => {
  await membership(companyA, firstUser, 'active')
  ports.responseRows.set('eq.' + companyA + ':eq.active', rows)
  const html = await view()
  expect(card(html, activeCard)).toBe('Saknas')
  expect(card(html, totalCard)).toBe('1')
})

it('enforces the existing platform guard before reaching the data loader', async () => {
  ports.admin.mockRejectedValueOnce(new Error('synthetic guard denial'))
  await expect(PlatformUsagePage()).rejects.toThrow('synthetic guard denial')
  expect(ports.requests).toEqual([])
})
