// Schemalagd gallring: autentisering, kill switch, dry-run och bolagsisolering.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const rpcMock = vi.fn()
const lockKeys: string[] = []
let companyRows: { id: string }[] = []

vi.mock('@/lib/automation/locks', () => ({
  withAutomationLock: async (input: { lockKey: string; run: () => Promise<unknown> }) => {
    lockKeys.push(input.lockKey)
    return input.run()
  },
}))

vi.mock('@/lib/supabase/service', () => {
  const query = () => {
    const q: Record<string, unknown> = {}
    let after: string | undefined
    q.select = () => q
    q.neq = () => q
    q.order = () => q
    q.gt = (_c: string, v: string) => { after = v; return q }
    q.limit = () => q
    q.then = (resolve: (v: unknown) => unknown) =>
      resolve({ data: companyRows.filter(r => after === undefined || r.id > after), error: null })
    return q
  }
  return {
    supabaseService: {
      from: () => query(),
      rpc: (fn: string, args: Record<string, unknown>) => rpcMock(fn, args),
      storage: {
        from: () => ({
          remove: async () => ({ error: null }),
          list: async () => ({ data: [], error: null }),
        }),
      },
    },
  }
})

import { GET } from '@/app/api/cron/gdpr/customer-data-purge/route'
import { readCustomerDataPurgeCronConfig, runCustomerDataPurgeForCompanies } from '@/lib/gdpr/customerDataPurgeCron'
import type { Rpc } from '@/lib/gdpr/customerDataFileDeletionJob'

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const ACTOR = '11111111-1111-4111-8111-111111111111'

function req(query = '', secret: string | null = 'cron-secret') {
  return new NextRequest(`https://ops.test/api/cron/gdpr/customer-data-purge${query}`, {
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
  })
}

function fileSummary(companyId: unknown, summary: unknown = []) {
  return { data: { mode: 'dry_run', company_id: companyId, summary, records: [{ record_id: 'never-expose' }] }, error: null }
}

function defaultRpc(fn: string, args?: Record<string, unknown>) {
  if (fn === 'gridex_purge_customer_derived_data_v1' && args?.p_dry_run) return fileSummary(args.p_company_id)
  if (fn === 'gridex_purge_customer_derived_data_v1') return { data: { mode: 'purge', summary: [] }, error: null }
  if (fn === 'gridex_customer_data_purge_file_queue_v1') return { data: [], error: null }
  return { data: null, error: { message: 'unexpected' } }
}

beforeEach(() => {
  rpcMock.mockReset()
  rpcMock.mockImplementation(async (fn: string, args) => defaultRpc(fn, args))
  lockKeys.length = 0
  companyRows = [{ id: A }, { id: B }]
  vi.stubEnv('CRON_SECRET', 'cron-secret')
  vi.stubEnv('CUSTOMER_DATA_PURGE_CRON_SECRET', '')
  vi.stubEnv('CUSTOMER_DATA_PURGE_ENABLED', '1')
  vi.stubEnv('CUSTOMER_DATA_PURGE_DRY_RUN', '')
  vi.stubEnv('CUSTOMER_DATA_PURGE_ACTOR_USER_ID', ACTOR)
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

describe('customer data purge cron route', () => {
  it('requires scheduler authentication', async () => {
    expect((await GET(req('', null))).status).toBe(401)
    expect((await GET(req('', 'wrong'))).status).toBe(401)
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('kill switch: does nothing unless CUSTOMER_DATA_PURGE_ENABLED=1', async () => {
    vi.stubEnv('CUSTOMER_DATA_PURGE_ENABLED', '')
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, skipped: 'disabled' })
    expect(rpcMock).not.toHaveBeenCalled()
    expect(lockKeys).toEqual([])
  })

  it('runs real purge then file job per company, each call scoped to one company', async () => {
    const res = await GET(req())
    expect(res.status).toBe(200)
    const calls = rpcMock.mock.calls.map(([fn, args]) => [fn, args.p_company_id, args.p_dry_run])
    expect(calls).toEqual([
      ['gridex_purge_customer_derived_data_v1', A, false],
      ['gridex_customer_data_purge_file_queue_v1', A, undefined],
      ['gridex_purge_customer_derived_data_v1', A, true],
      ['gridex_purge_customer_derived_data_v1', B, false],
      ['gridex_customer_data_purge_file_queue_v1', B, undefined],
      ['gridex_purge_customer_derived_data_v1', B, true],
    ])
    const purge = rpcMock.mock.calls[0][1]
    expect(purge.p_actor_user_id).toBe(ACTOR)
    expect(purge.p_categories).toEqual(['customer_monthly_metrics', 'normalized_metering_values', 'customer_case_attachments'])
    expect(lockKeys).toEqual(['gdpr:customer-data-purge:daily'])
  })

  it('honours dry-run via query flag and via env', async () => {
    await GET(req('?dry_run=1'))
    expect(rpcMock.mock.calls.filter(([fn]) => fn === 'gridex_purge_customer_derived_data_v1').every(([, a]) => a.p_dry_run === true)).toBe(true)
    rpcMock.mockClear()
    vi.stubEnv('CUSTOMER_DATA_PURGE_DRY_RUN', '1')
    const body = await (await GET(req())).json()
    expect(body.dry_run).toBe(true)
    expect(rpcMock.mock.calls.filter(([fn]) => fn === 'gridex_purge_customer_derived_data_v1').every(([, a]) => a.p_dry_run === true)).toBe(true)
  })

  it('a failing company does not stop the others and yields 207', async () => {
    rpcMock.mockImplementation(async (fn: string, args: Record<string, unknown>) =>
      fn === 'gridex_purge_customer_derived_data_v1' && args.p_company_id === A
        ? { data: null, error: { message: 'customer_data_purge_actor_not_company_member' } }
        : defaultRpc(fn, args))
    const res = await GET(req())
    expect(res.status).toBe(207)
    const body = await res.json()
    expect(body).toMatchObject({ ok: false, failed_count: 1, incomplete_count: 0, unavailable_check_count: 0 })
    expect(body.companies).toEqual([
      expect.objectContaining({ companyId: A, ok: false, errorCode: 'customer_data_purge_actor_not_company_member' }),
      expect.objectContaining({ companyId: B, ok: true }),
    ])
    // Filjobbet körs inte för bolaget vars radgallring fallerade.
    expect(rpcMock.mock.calls.some(([fn, a]) => fn === 'gridex_customer_data_purge_file_queue_v1' && a.p_company_id === A)).toBe(false)
  })
})

describe('customer data purge cron config and runner', () => {
  it('real mode without a configured actor fails each company closed without RPC', async () => {
    const rpc = vi.fn() as unknown as Rpc
    const out = await runCustomerDataPurgeForCompanies({
      companyIds: [A, B], actorUserId: null, dryRun: false, rpc,
      storage: { remove: vi.fn(), exists: vi.fn() },
    })
    expect(out.map(o => o.errorCode)).toEqual(['customer_data_purge_actor_not_configured', 'customer_data_purge_actor_not_configured'])
    expect(rpc).not.toHaveBeenCalled()
  })

  it('reads config strictly', () => {
    expect(readCustomerDataPurgeCronConfig({ CUSTOMER_DATA_PURGE_ENABLED: 'true' }, null)).toEqual({ enabled: false })
    expect(readCustomerDataPurgeCronConfig({ CUSTOMER_DATA_PURGE_ENABLED: '1', CUSTOMER_DATA_PURGE_ACTOR_USER_ID: 'x' }, null))
      .toEqual({ enabled: true, dryRun: false, actorUserId: null })
    expect(readCustomerDataPurgeCronConfig({ CUSTOMER_DATA_PURGE_ENABLED: '1', CUSTOMER_DATA_PURGE_ACTOR_USER_ID: ACTOR }, 'true'))
      .toEqual({ enabled: true, dryRun: true, actorUserId: ACTOR })
  })
})

// finding: retention review 2a "Batchgräns" (20261208300000): appen loopar medan
// more_remaining, med tak för antal batcher och en tidsbudget; loggar bara antal.
describe('customer data purge batch loop', () => {
  type Args = Record<string, unknown>
  const storage = { remove: vi.fn(), exists: vi.fn() }
  const batchReply = (n: number, more: boolean) => ({
    data: {
      mode: 'execute', limit: 2, more_remaining: more,
      summary: [
        { category: 'customer_monthly_metrics', purged: n, more_remaining: more },
        { category: 'normalized_metering_values', purged: n, more_remaining: false },
        { category: 'customer_case_attachments', queued: 0, more_remaining: false },
      ],
    },
    error: null,
  })
  function scriptedRpc(replies: Record<string, ReturnType<typeof batchReply>[]>) {
    const calls: [string, Args][] = []
    const rpc = (async (fn: string, args: Args) => {
      calls.push([fn, args])
      if (fn === 'gridex_customer_data_purge_file_queue_v1') return { data: [], error: null }
      if (args.p_dry_run) return fileSummary(args.p_company_id)
      const queue = replies[String(args.p_company_id)]
      return queue.shift() ?? batchReply(0, false)
    }) as unknown as Rpc
    return { rpc, calls, purgeCalls: () => calls.filter(([fn]) => fn === 'gridex_purge_customer_derived_data_v1') }
  }

  it('calls again while more_remaining, passes the limit, sums counts and then runs the file job once', async () => {
    const { rpc, calls, purgeCalls } = scriptedRpc({ [A]: [batchReply(2, true), batchReply(2, true), batchReply(1, false)] })
    const events: [string, Record<string, unknown>][] = []
    const out = await runCustomerDataPurgeForCompanies({
      companyIds: [A], actorUserId: ACTOR, dryRun: false, rpc, storage,
      log: (event, fields) => events.push([event, fields]), batch: { batchLimit: 2 },
    })
    expect(purgeCalls()).toHaveLength(4)
    expect(purgeCalls()[3][1]).toEqual({
      p_company_id: A, p_actor_user_id: null, p_categories: ['customer_case_attachments'], p_dry_run: true,
    })
    expect(purgeCalls().slice(0, 3).every(([, a]) => a.p_limit === 2 && a.p_company_id === A && a.p_dry_run === false)).toBe(true)
    expect(calls.map(([fn]) => fn)).toEqual([
      'gridex_purge_customer_derived_data_v1', 'gridex_purge_customer_derived_data_v1', 'gridex_purge_customer_derived_data_v1',
      'gridex_customer_data_purge_file_queue_v1', 'gridex_purge_customer_derived_data_v1',
    ])
    expect(out[0]).toMatchObject({ ok: true, purge: { batches: 3, complete: true } })
    expect(out[0].purge?.summary).toEqual([
      { category: 'customer_monthly_metrics', purged: 5, more_remaining: false },
      { category: 'normalized_metering_values', purged: 5, more_remaining: false },
      { category: 'customer_case_attachments', queued: 0, more_remaining: false },
    ])
    // Logs carry aggregate counts only: no record ids or hashes.
    expect(JSON.stringify(events)).not.toMatch(/record_id|records|sha256/)
    expect(events.find(([e]) => e === 'company_completed')?.[1]).toMatchObject({ purgeBatches: 3, purgeComplete: true })
  })

  it('stops at the max-batches cap, reports incomplete, still runs the file job and continues with the next company', async () => {
    const forever = Array.from({ length: 50 }, () => batchReply(2, true))
    const { rpc, purgeCalls } = scriptedRpc({ [A]: forever, [B]: [batchReply(1, false)] })
    const events: string[] = []
    const out = await runCustomerDataPurgeForCompanies({
      companyIds: [A, B], actorUserId: ACTOR, dryRun: false, rpc, storage,
      log: event => events.push(event), batch: { batchLimit: 2, maxBatchesPerCompany: 4 },
    })
    expect(purgeCalls().filter(([, a]) => a.p_company_id === A)).toHaveLength(4)
    expect(out[0]).toMatchObject({ companyId: A, ok: false, status: 'work_remaining', purge: { batches: 4, complete: false, stoppedBy: 'max_batches' } })
    expect(out[1]).toMatchObject({ companyId: B, ok: true, purge: { batches: 1, complete: true } })
    expect(events).toContain('purge_batch_limit_reached')
  })

  it('stops looping when the time budget is spent and fails remaining companies visibly without RPC', async () => {
    let clock = 0
    const { rpc, purgeCalls } = scriptedRpc({ [A]: Array.from({ length: 50 }, () => batchReply(2, true)), [B]: [batchReply(1, false)] })
    const tick = (async (fn: string, args: Args) => { clock += 1000; return rpc(fn, args) }) as unknown as Rpc
    const out = await runCustomerDataPurgeForCompanies({
      companyIds: [A, B], actorUserId: ACTOR, dryRun: false, rpc: tick, storage,
      batch: { batchLimit: 2, maxBatchesPerCompany: 100, timeBudgetMs: 3500, now: () => clock },
    })
    expect(purgeCalls().filter(([, a]) => a.p_company_id === A)).toHaveLength(4)
    expect(out[0]).toMatchObject({ companyId: A, purge: { complete: false, stoppedBy: 'time_budget' } })
    expect(out[1]).toEqual({ companyId: B, ok: false, status: 'work_remaining', errorCode: 'customer_data_purge_time_budget_exhausted' })
    expect(purgeCalls().some(([, a]) => a.p_company_id === B)).toBe(false)
  })

  it('dry-run makes exactly one unlimited call per company', async () => {
    const { rpc, purgeCalls } = scriptedRpc({ [A]: [batchReply(2, true)] })
    const out = await runCustomerDataPurgeForCompanies({ companyIds: [A], actorUserId: null, dryRun: true, rpc, storage })
    expect(purgeCalls()).toHaveLength(1)
    expect(purgeCalls()[0][1]).not.toHaveProperty('p_limit')
    expect(out[0].purge).toMatchObject({ batches: 1 })
  })

  it('an error in a later batch fails that company closed without the file job', async () => {
    const calls: string[] = []
    let n = 0
    const rpc = (async (fn: string) => {
      calls.push(fn)
      if (fn !== 'gridex_purge_customer_derived_data_v1') return { data: [], error: null }
      return ++n === 1 ? batchReply(2, true) : { data: null, error: { message: 'customer_data_purge_invalid_arguments' } }
    }) as unknown as Rpc
    const out = await runCustomerDataPurgeForCompanies({ companyIds: [A], actorUserId: ACTOR, dryRun: false, rpc, storage })
    expect(out).toEqual([{ companyId: A, ok: false, status: 'failed', errorCode: 'customer_data_purge_invalid_arguments' }])
    expect(calls).not.toContain('gridex_customer_data_purge_file_queue_v1')
  })
})

describe('scheduled purge operational outcomes', () => {
  it('reports unavailable file recheck without changing the legitimate data hold result', async () => {
    const item = { queue_id: 'fixture-queue-id', path_sha256: 'synthetic-hash', bucket: 'fixture', storage_path: 'fixture.pdf', attempts: 0 }
    rpcMock.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'gridex_customer_data_purge_file_queue_v1') return { data: [item], error: null }
      if (fn === 'gridex_customer_data_purge_file_claim_v1') {
        return args.p_company_id === A
          ? { data: null, error: { message: 'synthetic recheck outage' } }
          : { data: { decision: 'blocked', reason_codes: ['legal_hold'] }, error: null }
      }
      if (fn === 'gridex_customer_data_purge_file_outcome_v1') return { data: { status: 'blocked' }, error: null }
      return defaultRpc(fn, args)
    })
    const result = await GET(req())
    expect(result.status).toBe(207)
    expect(await result.json()).toMatchObject({
      ok: false, failed_count: 0, incomplete_count: 0, unavailable_check_count: 1,
      companies: [
        { companyId: A, ok: false, status: 'check_unavailable', files: { recheckUnavailable: 1, byDecision: { blocked: 1 } } },
        { companyId: B, ok: true, status: 'complete', files: { recheckUnavailable: 0, byDecision: { blocked: 1 } } },
      ],
    })
    const outcomes = rpcMock.mock.calls.filter(([name]) => name === 'gridex_customer_data_purge_file_outcome_v1')
    expect(outcomes).toHaveLength(1)
    expect(outcomes[0][1]).toMatchObject({ p_company_id: B, p_outcome: 'blocked' })
  })

  it('reports the batch cap to callers while still handling the remaining companies', async () => {
    rpcMock.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'gridex_purge_customer_derived_data_v1' && args.p_company_id === A && !args.p_dry_run) {
        return { data: { mode: 'execute', summary: [], more_remaining: true }, error: null }
      }
      return defaultRpc(fn, args)
    })
    const result = await GET(req())
    expect(result.status).toBe(207)
    expect(await result.json()).toMatchObject({
      ok: false, failed_count: 0, incomplete_count: 1, unavailable_check_count: 0,
      companies: [
        { companyId: A, ok: false, status: 'work_remaining', purge: { complete: false, stoppedBy: 'max_batches' } },
        { companyId: B, ok: true, status: 'complete', purge: { complete: true } },
      ],
    })
  })
})

describe('PROD-97: independent attachment progress', () => {
  it.each([
    { status: 'failed', attempts: 4, reserved: false },
    { status: 'deleting', attempts: 0, reserved: true },
  ])('does not report complete when the queue omits $status work', async item => {
    rpcMock.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (args.p_company_id === A && fn === 'gridex_customer_data_purge_file_queue_v1') {
        // The real queue RPC omits exhausted attempts and unexpired reservations.
        return { data: [item].filter(row => !row.reserved && row.attempts < Number(args.p_max_attempts)), error: null }
      }
      if (fn === 'gridex_purge_customer_derived_data_v1' && args.p_dry_run) {
        expect(args.p_categories).toEqual(['customer_case_attachments'])
        return fileSummary(args.p_company_id, [{ category: 'customer_case_attachments',
          decision: args.p_company_id === A ? 'would_purge' : 'blocked', records: 1 }])
      }
      return defaultRpc(fn, args)
    })
    const response = await GET(req())
    const body = await response.json()
    expect(response.status).toBe(207)
    expect(body).toMatchObject({
      ok: false, failed_count: 0, incomplete_count: 1, unavailable_check_count: 0,
      companies: [
        { companyId: A, ok: false, status: 'work_remaining', files: { total: 0, remainingCandidates: 1 } },
        { companyId: B, ok: true, status: 'complete', files: { remainingCandidates: 0 } },
      ],
    })
    expect(JSON.stringify(body)).not.toContain('never-expose')
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain('never-expose')
  })

  it('distinguishes a claim race from a successful policy hold', async () => {
    rpcMock.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'gridex_customer_data_purge_file_queue_v1' && args.p_company_id === A) {
        return { data: [{ queue_id: 'synthetic', attempts: 1 }], error: null }
      }
      if (fn === 'gridex_customer_data_purge_file_claim_v1') {
        return { data: { decision: 'blocked', reason_codes: ['claimed_by_other_worker'] }, error: null }
      }
      return defaultRpc(fn, args)
    })
    const response = await GET(req())
    expect(response.status).toBe(207)
    expect((await response.json()).companies[0]).toMatchObject({ status: 'work_remaining', files: { claimedElsewhere: 1 } })
    expect(rpcMock.mock.calls.some(([fn]) => fn.endsWith('file_outcome_v1'))).toBe(false)
  })

  it.each(['wrong-company', 'malformed', 'timeout'])('preserves row results when attachment verification fails: %s', async fault => {
    rpcMock.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'gridex_purge_customer_derived_data_v1' && args.p_company_id === A && args.p_dry_run) {
        if (fault === 'timeout') throw new Error('never-expose')
        return fault === 'malformed' ? fileSummary(A, [null]) : fileSummary(B)
      }
      return defaultRpc(fn, args)
    })
    const response = await GET(req())
    expect(response.status).toBe(207)
    expect(await response.json()).toMatchObject({
      ok: false, failed_count: 0, unavailable_check_count: 1,
      companies: [
        { companyId: A, status: 'check_unavailable', purge: { complete: true, batches: 1 } },
        { companyId: B, status: 'complete' },
      ],
    })
  })
})

describe('PROD-97 shared time budget and scheduler signal', () => {
  it('counts company selection against the budget before starting any purge', async () => {
    const request = req()
    const clock = vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(240000)
    try {
      const response = await GET(request)
      expect(response.status).toBe(207)
      expect(await response.json()).toMatchObject({ok:false, incomplete_count:2, failed_count:0})
      expect(rpcMock).not.toHaveBeenCalled()
    } finally { clock.mockRestore() }
  })

  it.each(['purge', 'queue', 'claim'])('stops new file work after the budget expires during %s', async stage => {
    let now = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
    const items = ['first', 'second'].map(queue_id => ({
      queue_id, path_sha256: 'synthetic-hash', bucket: 'fixture', storage_path: 'fixture.pdf', attempts: 0,
    }))
    try {
      rpcMock.mockImplementation(async (fn, args) => {
        if (fn === 'gridex_purge_customer_derived_data_v1' && stage === 'purge') now = 240000
        if (fn === 'gridex_customer_data_purge_file_queue_v1') {
          if (stage === 'queue') now = 240000
          return { data: items, error: null }
        }
        if (fn === 'gridex_customer_data_purge_file_claim_v1') {
          now = 240000
          return { data: { decision: 'allowed', reason_codes: [] }, error: null }
        }
        if (fn === 'gridex_customer_data_purge_file_outcome_v1') return { data: { status: 'deleted' }, error: null }
        return defaultRpc(fn, args)
      })
      const response = await GET(req())
      const body = await response.json()
      expect(response.status).toBe(207)
      expect(body).toMatchObject({
        ok:false, incomplete_count:2, failed_count:0, unavailable_check_count:0,
        companies:[
          {companyId:A, status:'work_remaining', purge:{complete:true}, files:{stoppedBy:'time_budget', total:stage === 'claim' ? 1 : 0}},
          {companyId:B, status:'work_remaining', errorCode:'customer_data_purge_time_budget_exhausted'},
        ],
      })
      expect(rpcMock.mock.calls.map(([fn]) => fn)).toEqual([
        'gridex_purge_customer_derived_data_v1',
        ...(stage !== 'purge' ? ['gridex_customer_data_purge_file_queue_v1'] : []),
        ...(stage === 'claim' ? ['gridex_customer_data_purge_file_claim_v1', 'gridex_customer_data_purge_file_outcome_v1'] : []),
      ])
      const finished = vi.mocked(console.info).mock.calls.map(([line]) => JSON.parse(line))
        .find(message => message.event === 'finished' && message.runId === body.run_id)
      expect(finished).toMatchObject({httpStatus:207, ok:false, incompleteCount:2, failedCount:0, elapsedMs:240000})
      expect(JSON.stringify(finished)).not.toContain('fixture.pdf')
    } finally { clock.mockRestore() }
  })
})
