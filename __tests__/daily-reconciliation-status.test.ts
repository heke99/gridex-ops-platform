import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GET, POST } from '@/app/api/cron/reconciliation/daily/route'

const ports = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), readiness: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: ports.from, rpc: ports.rpc } }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: ports.readiness }))

const tenantA = 'aaaaaaaa-0000-4000-8000-000000000001'
const tenantB = 'bbbbbbbb-0000-4000-8000-000000000002'
const secret = 'synthetic-daily-reconciliation-scheduler'
const url = 'https://fixture.invalid/api/cron/reconciliation/daily'

type TableRow = Record<string, unknown>
type TableReply = { data: TableRow[] | null; error: { code: string; message: string } | null }

function canonicalReport(companyId: string, checks: Record<string, number | string>) {
  return { checked_at: '2026-11-28T05:10:00Z', companies: { [companyId]: checks } }
}

const reads = new Map<string, TableReply>()
const canonical = vi.fn()

function request(method: 'GET' | 'POST' = 'GET', companyId?: string) {
  const endpoint = new URL(url)
  if (companyId) endpoint.searchParams.set('company_id', companyId)
  return new NextRequest(endpoint, { method, headers: { authorization: `Bearer ${secret}` } })
}

function tableQuery(table: string) {
  const reply = reads.get(table) ?? { data: [], error: null }
  const chain = {
    select: () => chain,
    eq: () => chain,
    neq: () => chain,
    in: () => chain,
    is: () => chain,
    lte: () => chain,
    order: () => chain,
    limit: () => chain,
    then<T>(resolve: (result: TableReply) => T) {
      return Promise.resolve(reply).then(resolve)
    },
  }
  return chain
}

beforeEach(() => {
  vi.stubEnv('RECONCILIATION_CRON_SECRET', secret)
  vi.stubEnv('CRON_SECRET', undefined)
  reads.clear()
  reads.set('companies', { data: [{ id: tenantA }, { id: tenantB }], error: null })
  ports.from.mockReset().mockImplementation(tableQuery)
  ports.readiness.mockReset().mockResolvedValue(undefined)
  canonical.mockReset().mockImplementation(async (companyId: string) => ({
    data: canonicalReport(companyId.toLowerCase(), { membership_without_role: 0 }),
    error: null,
  }))
  ports.rpc.mockReset().mockImplementation(async (name: string, args: { p_company_id: string }) => {
    if (name === 'gridex_acquire_automation_lock') return { data: true, error: null }
    if (name === 'gridex_release_automation_lock') return { data: null, error: null }
    if (name === 'canonical_run_architecture_reconciliation') return canonical(args.p_company_id)
    throw Error(`Unexpected RPC: ${name}`)
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it('reports tenant transport failure without dropping the completed sibling tenant report', async () => {
  const good = canonicalReport(tenantA, { membership_without_role: 1 })
  canonical.mockImplementation(async (companyId: string) => companyId === tenantA
    ? { data: good, error: null }
    : { data: null, error: { code: '57014', message: 'synthetic timeout' } })

  const response = await GET(request())

  expect(response.status).toBe(503)
  expect(await response.json()).toMatchObject({
    ok: false,
    code: 'daily_reconciliation_incomplete',
    result: { canonicalArchitecture: {
      company_count: 2,
      failed_count: 1,
      ok: false,
      companies: [
        { company_id: tenantA, ok: true, checks: good },
        { company_id: tenantB, ok: false, error_code: '57014' },
      ],
    } },
  })
  expect(canonical.mock.calls).toEqual([[tenantA], [tenantB]])
})

it('reports a native subcheck error as incomplete and retains the tenant report', async () => {
  const partial = canonicalReport(tenantA, { membership_without_role: 2, duplicate_role_error: '42P01' })
  canonical.mockResolvedValueOnce({ data: partial, error: null })

  const response = await POST(request('POST', tenantA))

  expect(response.status).toBe(503)
  expect(await response.json()).toMatchObject({
    ok: false,
    result: { canonicalArchitecture: {
      company_count: 1,
      failed_count: 1,
      ok: false,
      companies: [{ company_id: tenantA, ok: false, checks: partial }],
    } },
  })
})

it('reports an unavailable application check while retaining the completed native report', async () => {
  reads.set('billing_underlays', { data: null, error: { code: '42P01', message: 'synthetic missing relation' } })
  const response = await GET(request('GET', tenantA))

  expect(response.status).toBe(503)
  expect(await response.json()).toMatchObject({
    ok: false,
    result: {
      applicationChecks: { checks: expect.arrayContaining([expect.objectContaining({ error: 'schema_missing' })]) },
      canonicalArchitecture: { company_count: 1, failed_count: 0, ok: true },
    },
  })
})

it('keeps detected business findings and a scoped successful report at HTTP 200', async () => {
  reads.set('customer_contracts', { data: [{ id: 'finding-contract', customer_id: null }], error: null })
  const completed = canonicalReport(tenantA, { membership_without_role: 2 })
  canonical.mockResolvedValueOnce({ data: completed, error: null })

  const response = await GET(request('GET', tenantA.toUpperCase()))

  expect(response.status).toBe(200)
  const body = await response.json()
  expect(body).toMatchObject({
    ok: true,
    result: {
      applicationChecks: { criticalCount: expect.any(Number), checks: expect.arrayContaining([
        expect.objectContaining({ key: 'contracts_missing_links', count: 1 }),
      ]) },
      canonicalArchitecture: { failed_count: 0, ok: true, companies: [
        { company_id: tenantA.toUpperCase(), ok: true, checks: completed },
      ] },
    },
  })
  expect(body.result.applicationChecks.criticalCount).toBeGreaterThan(0)
  expect(body).not.toHaveProperty('code')
  expect(canonical).toHaveBeenCalledExactlyOnceWith(tenantA.toUpperCase())
  expect(ports.from).not.toHaveBeenCalledWith('companies')
})

it('rejects a missing native result as incomplete', async () => {
  canonical.mockResolvedValueOnce({ data: null, error: null })
  const response = await GET(request('GET', tenantA))
  expect(response.status).toBe(503)
  expect(await response.json()).toMatchObject({
    ok: false,
    result: { canonicalArchitecture: { failed_count: 1, ok: false } },
  })
})

it('releases the lock after failure and runs only once per separately requested retry', async () => {
  canonical.mockResolvedValueOnce({ data: null, error: { code: '57014' } })

  expect((await GET(request('GET', tenantA))).status).toBe(503)
  expect((await GET(request('GET', tenantA))).status).toBe(200)

  expect(canonical.mock.calls).toEqual([[tenantA], [tenantA]])
  const rpcCalls = ports.rpc.mock.calls
  expect(rpcCalls.map(([name]) => name)).toEqual([
    'gridex_acquire_automation_lock', 'canonical_run_architecture_reconciliation', 'gridex_release_automation_lock',
    'gridex_acquire_automation_lock', 'canonical_run_architecture_reconciliation', 'gridex_release_automation_lock',
  ])
  for (const [acquire, release] of [[0, 2], [3, 5]]) {
    expect(rpcCalls[acquire][1]).toMatchObject({
      p_company_id: tenantA,
      p_lock_key: `reconciliation:daily:${tenantA}`,
    })
    expect(rpcCalls[release][1]).toEqual({
      p_lock_key: rpcCalls[acquire][1].p_lock_key,
      p_lock_token: rpcCalls[acquire][1].p_lock_token,
    })
  }
  expect(rpcCalls[0][1].p_lock_token).not.toBe(rpcCalls[3][1].p_lock_token)
})

it('keeps unauthorized requests outside the schema, data and lock paths', async () => {
  const response = await GET(new NextRequest(url))
  expect(response.status).toBe(401)
  expect(ports.readiness).not.toHaveBeenCalled()
  expect(ports.from).not.toHaveBeenCalled()
  expect(ports.rpc).not.toHaveBeenCalled()
})
