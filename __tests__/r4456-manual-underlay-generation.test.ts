// r4456: 23.1. Browser continuation + real POST + manual controller.
// The separate native volume test exercises PostgreSQL and the meter engine.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/internal/billing/generate-underlay/route'
import { requestUnderlayReceipt } from '@/lib/billing/underlayGenerationClient'
import { uuid } from './helpers/billingUnderlayFixture'

const io = vi.hoisted(() => ({
  access: vi.fn(),
  company: vi.fn(),
  engine: vi.fn(),
  periods: vi.fn(),
  open: vi.fn(),
  rpc: vi.fn(),
}))
vi.mock('@/lib/admin/apiGuards', () => ({
  requireAdminApiAccess: io.access,
  requireAdminOperationalCompany: io.company,
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => {} }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({ assertBillingPeriodOpen: io.open }))
vi.mock('@/lib/billing/underlayEngine', () => ({
  generateBillingUnderlaysForMonth: io.engine,
  loadSupplyPeriods: io.periods,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))

const scope = { companyId: uuid(1), actorUserId: uuid(2), billingMonth: '2026-11' }
const intent = 'browser-manual-2026-11'
const points = Array.from({ length: 500 }, (_, i) => ({ point: uuid(100 + i), key: 'meter:' + uuid(1000 + i) }))
const results = points.map((_, i) => ({
  underlayId: uuid(2000 + i),
  status: 'ready_for_pricing',
  sourceTable: 'normalized_metering_values',
  sourceRows: i % 2 ? 2880 : 720,
  warnings: [],
}))
const receipt = {
  billingMonth: scope.billingMonth,
  scope: { customerId: null, meteringPointId: null },
  sourceTable: 'normalized_metering_values',
  sourceRows: 900000,
  underlays: 500,
  readyForPricing: 500,
  needsReview: 0,
  results,
}

beforeEach(() => {
  vi.resetAllMocks()
  io.access.mockResolvedValue({ guard: { userId: scope.actorUserId } })
  io.company.mockResolvedValue(scope.companyId)
  io.periods.mockResolvedValue(points.map((p) => ({ metering_point_id: p.point })))
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, options: RequestInit) => POST(new Request('http://local.invalid' + url, options))),
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function serveRun() {
  let index = 0
  let inFlight = 0
  let maxInFlight = 0
  const keys = new Set<string>()
  io.rpc.mockImplementation(async (name, args) => {
    if (name === 'gridex_read_underlay_generation_receipt_v1') return { data: null, error: null }
    if (name !== 'gridex_manual_underlay_run_v1') throw new Error('unexpected RPC ' + name)
    expect(args).toMatchObject({
      p_company_id: scope.companyId,
      p_actor_user_id: scope.actorUserId,
      p_scope: { billingMonth: scope.billingMonth, ...receipt.scope },
    })
    keys.add(args.p_intent_key)
    if (args.p_finish) {
      expect(index).toBe(500)
      return { data: { receipt }, error: null }
    }
    return { data: { pending: points.slice(index) }, error: null }
  })
  io.engine.mockImplementation(async (input) => {
    const part = points[index++]
    expect(input).toEqual({
      companyId: scope.companyId,
      billingMonth: scope.billingMonth,
      createdBy: scope.actorUserId,
      meteringPointId: part.point,
      intentKey: part.key,
    })
    maxInFlight = Math.max(maxInFlight, ++inFlight)
    await Promise.resolve()
    inFlight--
  })
  return { keys, maxInFlight: () => maxInFlight }
}

it('re-authorizes each browser continuation and returns only the final receipt', async () => {
  const run = serveRun()
  const response = await requestUnderlayReceipt(scope, intent)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ data: receipt })
  expect(fetch).toHaveBeenCalledTimes(20)
  expect(io.access).toHaveBeenCalledTimes(20)
  expect(io.company).toHaveBeenCalledTimes(20)
  expect(io.periods).not.toHaveBeenCalled()
  expect(io.engine).toHaveBeenCalledTimes(500)
  expect(run.keys).toEqual(new Set([intent]))
  expect(run.maxInFlight()).toBe(1)
})
it.each([true, false])('keeps older clients synchronous, never one large company write (key=%s)', async (keyed) => {
  const run = serveRun()
  const response = await POST(
    new Request('http://local.invalid/', {
      method: 'POST',
      headers: keyed ? { 'Idempotency-Key': intent } : {},
      body: JSON.stringify({ billing_month: scope.billingMonth }),
    }),
  )
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ data: receipt })
  expect(run.keys.size).toBe(1)
  expect([...run.keys][0]).toEqual(keyed ? intent : expect.stringMatching(/^[0-9a-f-]{36}$/))
  expect(io.engine).toHaveBeenCalledTimes(500)
  expect(run.maxInFlight()).toBe(1)
})
it('stops without a second write when access changes between requests', async () => {
  serveRun()
  io.company.mockResolvedValueOnce(scope.companyId).mockResolvedValue(uuid(3))
  const response = await requestUnderlayReceipt(scope, intent)
  expect(response.status).toBe(409)
  expect(io.engine).toHaveBeenCalledTimes(25)
  expect(fetch).toHaveBeenCalledTimes(2)
})
it('never acknowledges a read failure or turns it into a customer hold', async () => {
  serveRun()
  io.engine.mockRejectedValueOnce({ code: '57014', message: 'statement timeout' })
  const response = await requestUnderlayReceipt(scope, intent)
  expect(response.status).toBe(500)
  expect(io.engine).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledOnce()
  expect(io.rpc.mock.calls.some(([, args]) => args.p_finish)).toBe(false)
})
it('rejects repeated progress instead of retrying indefinitely', async () => {
  vi.mocked(fetch).mockImplementation(async () => Response.json({ pending: 12 }, { status: 202 }))
  await expect(requestUnderlayReceipt(scope, intent)).rejects.toThrow('underlay_client_receipt_unconfirmed')
  expect(fetch).toHaveBeenCalledTimes(2)
})
