// ops-finding: OPS-1711-48
// A bulk activation keeps going after a local per-request failure, pauses on a system failure, and always
// stores one run receipt with per-request outcomes and returns a summary of completed, failed and unprocessed.
import { beforeEach, expect, it, vi } from 'vitest'
import { bulkFinalizeReadySupplierSwitchesAction } from '@/app/admin/operations/actions'

const companyId = '11111111-1111-4111-8111-111111111111'
const actorId = '33333333-3333-4333-8333-333333333333'
const customerId = '66666666-6666-4666-8666-666666666666'
const siteId = '77777777-7777-4777-8777-777777777777'
const updatedAt = '2026-10-01T12:00:00Z'

const io = vi.hoisted(() => ({
  audit: [] as Record<string, unknown>[],
  rpc: vi.fn(),
  getSwitch: vi.fn(),
  validationWrite: vi.fn(),
  archive: vi.fn(),
  selectReady: vi.fn(),
  finalize: vi.fn(),
  isPlatform: false,
}))

vi.mock('next/cache', () => ({revalidatePath: () => {}}))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) } }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async (permissions: string[]) => {
    expect(permissions).toEqual(['masterdata.write'])
    return {userId:actorId, companyId, isPlatformAdmin:io.isPlatform}
  },
  isPlatformAdminContext: (actor: {isPlatformAdmin:boolean}) => actor.isPlatformAdmin,
}))
vi.mock('@/lib/tenant/scope', () => ({getOperationalCompanyScope: () => { throw Error('unexpected fallback scope') }}))
vi.mock('@/lib/supabase/server', () => ({createSupabaseServerClient: async () => ({
  rpc:io.rpc, auth:{getUser:async () => ({data:{user:{id:actorId}}})},
})}))
vi.mock('@/lib/supabase/service', async () => {
  const {createClient} = await import('@supabase/supabase-js')
  const supabaseService = createClient('http://127.0.0.1:65431','fixture-key',{
    auth:{persistSession:false,autoRefreshToken:false},
    global:{fetch:async (request, init) => {
      expect(new URL(String(request)).pathname).toBe('/rest/v1/audit_logs')
      expect(init?.method).toBe('POST')
      io.audit.push(JSON.parse(String(init?.body)))
      return new Response(null,{status:201})
    }},
  })
  return {supabaseService}
})
vi.mock('@/lib/operations/db', () => ({
  getSupplierSwitchRequestById:io.getSwitch,
  archiveSupplierSwitchEvent:io.archive,
  updateSupplierSwitchValidationSnapshot:io.validationWrite,
  findCustomerSiteById:async () => ({id:siteId,status:'draft'}),
  listMeteringPointsForSite:async () => [],
  listPowersOfAttorneyByCustomerId:async () => [],
  createSupplierSwitchEvent:async () => {},
  syncCustomerOperationsForCustomer:async () => {},
  finalizeSupplierSwitchExecution:io.finalize,
}))
vi.mock('@/lib/operations/readiness', () => ({evaluateSiteSwitchReadiness:() => ({isReady:false,issues:[]})}))
vi.mock('@/lib/operations/supplierSwitchActivation', () => ({getSupplierSwitchActivationReadiness:() => ({ready:true})}))
vi.mock('@/lib/operations/readyBulkCandidates', () => ({readCompleteBulkReadySelection:io.selectReady}))
vi.mock('@/lib/operations/switchActivationAuthority', () => ({
  readSwitchActivationCompanyIds: async (_client:unknown, actor:string, companies:string[]) => {
    expect(actor).toBe(actorId)
    return new Set(companies)
  },
}))

const rid = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`
const accepted = (n: number) => ({id:rid(n), company_id:companyId, customer_id:customerId, site_id:siteId, metering_point_id:null, status:'accepted', updated_at:updatedAt})
const done = (n: number) => ({ alreadyCompleted:false, request:{...accepted(n),status:'completed'}, requestBefore:accepted(n),
  siteBefore:{id:siteId,customer_id:customerId}, siteAfter:{id:siteId,customer_id:customerId} })

beforeEach(() => {
  vi.resetAllMocks()
  io.isPlatform = false
  io.audit.length = 0
  io.selectReady.mockResolvedValue({ready:[accepted(1),accepted(2),accepted(3)],accepted:[accepted(1),accepted(2),accepted(3)]})
})

async function runRedirect() {
  const error = await bulkFinalizeReadySupplierSwitchesAction().then(() => null, (e: { url?: string }) => e)
  return error?.url ? new URL(error.url, 'http://ops.local') : null
}
const runReceipt = () => io.audit.find(row => row.action === 'supplier_switch_ready_queue_bulk_execution_ran') as { metadata: Record<string, unknown> } | undefined

it('continues with C after a local failure on B and reports the run', async () => {
  const attempted: string[] = []
  io.finalize.mockImplementation(async (_c: unknown, options: {requestId: string}) => {
    attempted.push(options.requestId)
    if (options.requestId === rid(2)) throw {code:'P0001', message:'supplier_switch_activation_conflict'}
    return done(Number(options.requestId.slice(-1)))
  })
  const url = await runRedirect()
  expect(attempted).toEqual([rid(1), rid(2), rid(3)])
  expect(url?.pathname).toBe('/admin/operations/ready-to-execute')
  expect(url?.searchParams.get('completed')).toBe('2')
  expect(url?.searchParams.get('failed')).toBe('1')
  expect(url?.searchParams.get('unprocessed')).toBe('0')
  const receipt = runReceipt()
  expect(receipt?.metadata).toMatchObject({ completedCount:2, failedCount:1, unprocessedCount:0, pausedBySystemError:false })
  expect(receipt?.metadata.runId).toBe(url?.searchParams.get('bulk_run'))
  expect(receipt?.metadata.outcomes).toEqual([
    {requestId:rid(1), outcome:'completed'}, {requestId:rid(2), outcome:'failed', code:'P0001'}, {requestId:rid(3), outcome:'completed'},
  ])
})

it('pauses on a system failure and reports the remaining requests as unprocessed', async () => {
  const attempted: string[] = []
  io.finalize.mockImplementation(async (_c: unknown, options: {requestId: string}) => {
    attempted.push(options.requestId)
    if (options.requestId === rid(2)) throw {code:'08006', message:'connection failure'}
    return done(Number(options.requestId.slice(-1)))
  })
  const url = await runRedirect()
  expect(attempted).toEqual([rid(1), rid(2)])
  expect(url?.searchParams.get('completed')).toBe('1')
  expect(url?.searchParams.get('failed')).toBe('1')
  expect(url?.searchParams.get('unprocessed')).toBe('1')
  expect(url?.searchParams.get('paused')).toBe('1')
  expect(runReceipt()?.metadata).toMatchObject({ pausedBySystemError:true, unprocessedCount:1 })
})

it('a fully successful run keeps the ordinary result without a failure summary', async () => {
  io.finalize.mockImplementation(async (_c: unknown, options: {requestId: string}) => done(Number(options.requestId.slice(-1))))
  expect(await runRedirect()).toBeNull()
  expect(runReceipt()?.metadata).toMatchObject({ completedCount:3, failedCount:0, unprocessedCount:0 })
})

it('the ready-to-execute summary reads the returned counts and rejects malformed input', async () => {
  const { readBulkActivationSummary, bulkActivationSummaryLines } = await import('@/lib/operations/bulkActivationSummary')
  const summary = readBulkActivationSummary({ bulk_run: '11111111-1111-4111-8111-111111111111', completed: '1', failed: '1', followup_failed: '0',
    waiting: '0', blocked: '0', unprocessed: '1', paused: '1', receipt: '1' })
  expect(summary).toMatchObject({ completed: 1, failed: 1, unprocessed: 1, paused: true })
  const lines = bulkActivationSummaryLines(summary!).join(' ')
  expect(lines).toContain('Obehandlade: 1.')
  expect(lines).toContain('pausades')
  expect(readBulkActivationSummary({ bulk_run: 'x', completed: '1' })).toBeNull()
  expect(readBulkActivationSummary({ bulk_run: '11111111-1111-4111-8111-111111111111', completed: '-1', failed: '0', followup_failed: '0', waiting: '0', blocked: '0', unprocessed: '0' })).toBeNull()
})
