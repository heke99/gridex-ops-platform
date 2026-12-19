// Two-tenant step 2 (batch 3): internal billing commands keyed by body/query.
// - /api/internal/billing/requalify-single-e66 GET/POST: refuses a guard without a
//   selected company; the native requalification and the selection read receive
//   the session company B, and a company A value id is refused (404) natively.
// - /api/internal/billing/period-locks GET/POST: the lock read/write receives the
//   session company B, never a ?company_id / body company_id of company A.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  guard: null as null | { userId: string; companyId: string | null; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  calls: [] as Array<{ name: string; input: Row }>,
}))
const companyA = '23000000-0000-4000-8000-00000000000a'
const companyB = '23000000-0000-4000-8000-00000000000b'
const valueA = '23000000-0000-4000-8000-0000000000a1'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.guard }),
  requireAdminOperationalCompany: async (guard: { companyId: string }) => guard.companyId,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Row) => {
  io.calls.push({ name, input: args })
  // Native: the value belongs to company A only.
  return args.p_company_id === companyA && args.p_normalized_value_id === valueA
    ? { data: { normalizedValueId: valueA, replayed: false, receipt: { contractId: valueA, eventId: valueA, effectiveDate: '2026-12-01', cutoffAt: '2026-12-01T00:00:00Z', recordedAt: '2026-12-01T00:00:00Z' } }, error: null }
    : { data: null, error: { code: '23514', message: 'planned_move_out_requalification_value_scope_mismatch' } }
} } }))
const record = (name: string, result: unknown) => async (input: Row) => { io.calls.push({ name, input }); return result }
vi.mock('@/lib/billing/singleE66RequalificationSelection', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/billing/singleE66RequalificationSelection')>(),
  findSingleE66RequalificationSelection: async (companyId: string, input: Row) => { io.calls.push({ name: 'findSelection', input: { companyId, ...input } }); return { status: 'missing' } },
}))
vi.mock('@/lib/billing/invoiceReadiness', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/billing/invoiceReadiness')>(),
  getBillingPeriodLock: record('getBillingPeriodLock', null),
  lockBillingPeriod: record('lockBillingPeriod', { status: 'locked' }),
  unlockBillingPeriod: record('unlockBillingPeriod', { status: 'open' }),
}))

type Handler = (request: Request) => Promise<Response>
let requalify: { GET: Handler; POST: Handler }
let periodLocks: { GET: Handler; POST: Handler }
beforeAll(async () => {
  requalify = await import('@/app/api/internal/billing/requalify-single-e66/route') as unknown as typeof requalify
  periodLocks = await import('@/app/api/internal/billing/period-locks/route') as unknown as typeof periodLocks
}, 120_000)
function actAsAdminOf(companyId: string | null) {
  io.guard = { userId: '23000000-0000-4000-8000-0000000005b1', companyId, roles: ['admin'], isPlatformAdmin: false,
    permissions: ['metering.write', 'billing_underlay.write', 'billing_underlay.read', 'billing_underlay.export', 'billing.settings.manage'] }
}
beforeEach(() => { io.calls = [] })
const json = (url: string, body: Row) => new Request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

describe('POST /api/internal/billing/requalify-single-e66', () => {
  const body = { normalizedValueId: valueA, environment: 'test' }
  it('refuses an admin of company B for a company A value (404) and binds the native call to company B', async () => {
    actAsAdminOf(companyB)
    const response = await requalify.POST(json(`https://ops.example.test/api/internal/billing/requalify-single-e66?company_id=${companyA}`, body))
    expect(response.status).toBe(404)
    expect(io.calls).toEqual([expect.objectContaining({ input: expect.objectContaining({ p_company_id: companyB }) })])
  })
  it('refuses a guard without a selected company before any native call', async () => {
    actAsAdminOf(null)
    expect((await requalify.POST(json('https://ops.example.test/x', body))).status).toBe(403)
    expect(io.calls).toEqual([])
  })
  it('requalifies the value for an admin of company A (positive control)', async () => {
    actAsAdminOf(companyA)
    expect((await requalify.POST(json('https://ops.example.test/x', body))).status).toBe(200)
  })
})

describe('GET /api/internal/billing/requalify-single-e66', () => {
  it('reads the selection in the session company B', async () => {
    actAsAdminOf(companyB)
    await requalify.GET(new Request('https://ops.example.test/x?point=735999999999999999&from=2026-11-01T00:00:00%2B01:00&until=2026-11-01T01:00:00%2B01:00&environment=test'))
    expect(io.calls).toEqual([{ name: 'findSelection', input: expect.objectContaining({ companyId: companyB }) }])
  })
})

describe('/api/internal/billing/period-locks', () => {
  it('GET reads the lock of the session company B, ignoring ?company_id', async () => {
    actAsAdminOf(companyB)
    await periodLocks.GET(new Request(`https://ops.example.test/x?billing_month=2026-11&company_id=${companyA}`))
    expect(io.calls).toEqual([{ name: 'getBillingPeriodLock', input: expect.objectContaining({ companyId: companyB }) }])
  })
  it.each(['lock', 'unlock'])('POST %s writes the lock of the session company B, ignoring body company_id', async action => {
    actAsAdminOf(companyB)
    await periodLocks.POST(json(`https://ops.example.test/x?company_id=${companyA}`, { billing_month: '2026-11', action, company_id: companyA, companyId: companyA }))
    expect(io.calls).toHaveLength(1)
    expect(io.calls[0].input).toMatchObject({ companyId: companyB })
  })
})
