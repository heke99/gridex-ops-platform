import { beforeEach, describe, expect, it, vi } from 'vitest'

// API-203, API-204, API-209: the worker publishes a successful follow-up event
// only after the job status transition is acknowledged, a publish failure after
// a persisted transition is reported separately (not as a lost lock), and the
// counters follow the stored status.
type Row = Record<string, unknown>
const state = vi.hoisted(() => ({
  jobs: [] as Row[],
  updates: [] as Array<{ id: unknown; token: unknown; patch: Row }>,
  updateResponses: [] as Array<{ data: unknown; error: unknown }>,
  emitted: [] as Row[],
  emitFail: false,
  outcome: { status: 'completed', result: { ok: true } } as Row | Error,
  claimCalls: [] as Row[],
  terminalized: 0 as number,
  terminalizeError: null as null | { code: string; message: string },
  gate: null as null | Promise<void>,
  started: 0,
}))

vi.mock('@/lib/supabase/service', () => {
  function table() {
    const filters: Record<string, unknown> = {}
    let patch: Row | null = null
    const builder: Record<string, unknown> = {}
    builder.update = (value: Row) => { patch = value; return builder }
    builder.select = () => builder
    builder.eq = (column: string, value: unknown) => { filters[column] = value; return builder }
    builder.is = () => builder
    builder.maybeSingle = async () => {
      if (patch) {
        state.updates.push({ id: filters.id, token: filters.lock_token, patch })
        return state.updateResponses.shift() ?? { data: { id: filters.id }, error: null }
      }
      return { data: null, error: null }
    }
    return builder
  }
  return {
    supabaseService: {
      rpc: async (name: string, args: Row) => {
        // GDPR art. 18 check before each job (lib/gdpr/restriction.ts): not restricted here.
        if (name === 'gridex_customer_processing_restricted_v1') return { data: false, error: null }
        if (name === 'gridex_terminalize_exhausted_customer_operation_jobs') {
          return state.terminalizeError ? { data: null, error: state.terminalizeError } : { data: state.terminalized, error: null }
        }
        state.claimCalls.push(args)
        return { data: state.jobs.splice(0, Number(args.p_limit)), error: null }
      },
      from: () => table(),
    },
  }
})
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customers/customerOperationEvents', () => ({
  emitCustomerOperationEvent: async (input: Row) => {
    if (state.emitFail) throw new Error('synthetic event store outage')
    state.emitted.push(input)
  },
}))
const continuation = vi.hoisted(() => ({
  continueWebsiteCustomerApplication: async () => {
    state.started += 1
    if (state.gate) await state.gate
    if (state.outcome instanceof Error) throw state.outcome
    return state.outcome
  },
}))
vi.mock('@/lib/website/customerApplications', () => continuation)
vi.mock('@/lib/website/customerApplicationRepair', () => continuation)

import { processCustomerOperationJobs } from '@/lib/customer-operations/automation'

function job(id: string): Row {
  return {
    id,
    company_id: '11111111-1111-4111-8111-111111111111',
    customer_id: '22222222-2222-4222-8222-222222222222',
    customer_site_id: null,
    metering_point_id: null,
    job_type: 'customer_application_continuation',
    status: 'running',
    priority: 0,
    idempotency_key: `k-${id}`,
    payload: { application_id: '33333333-3333-4333-8333-333333333333' },
    result: null,
    attempts: 1,
    max_attempts: 5,
    run_after: '2026-12-01T00:00:00.000Z',
    locked_at: '2026-12-01T00:00:00.000Z',
    locked_by: 'worker',
    lock_token: `token-${id}`,
    last_error: null,
    created_by: null,
    operation_id: `op-${id}`,
  }
}

beforeEach(() => {
  state.jobs = []
  state.updates = []
  state.updateResponses = []
  state.emitted = []
  state.emitFail = false
  state.outcome = { status: 'completed', result: { ok: true } }
  state.claimCalls = []
  state.terminalized = 0
  state.terminalizeError = null
  state.gate = null
  state.started = 0
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe('customer operation worker status acknowledgement', () => {
  it('API-203: does not publish or count completion when the final status was not persisted', async () => {
    state.jobs = [job('a')]
    state.updateResponses = [{ data: null, error: { code: '42703', message: 'column "stale_reason" does not exist' } }]
    const result = await processCustomerOperationJobs({ workerId: 'w', limit: 5 })
    expect(state.emitted).toEqual([])
    expect(result).toMatchObject({ claimed: 1, completed: 0, statusNotPersisted: 1 })
    expect(result.errors).toEqual([expect.stringContaining('customer_operation_job_status_not_persisted')])
  })

  it('API-203: does not publish when the lock was lost before the final transition', async () => {
    state.jobs = [job('a')]
    state.updateResponses = [{ data: null, error: null }]
    const result = await processCustomerOperationJobs({ workerId: 'w', limit: 5 })
    expect(state.emitted).toEqual([])
    expect(result).toMatchObject({ completed: 0, statusNotPersisted: 1 })
    expect(state.updates).toHaveLength(1)
  })

  it('API-204: a follow-up publish failure after a persisted completion is reported without a lock-lost retry', async () => {
    state.jobs = [job('a'), job('b')]
    state.emitFail = true
    const result = await processCustomerOperationJobs({ workerId: 'w', limit: 5 })
    expect(result).toMatchObject({ claimed: 2, completed: 2, failed: 0, followUpEventFailures: 2 })
    expect(result.errors).toEqual([
      expect.stringContaining('customer_operation_follow_up_event_failed'),
      expect.stringContaining('customer_operation_follow_up_event_failed'),
    ])
    expect(result.errors.join(' ')).not.toContain('lock_lost')
    // Only the acknowledged final transition per job; no second write with the cleared token.
    expect(state.updates.map((update) => update.patch.status)).toEqual(['completed', 'completed'])
  })

  it('API-204: an error inside failure handling is reported per job and does not reject the batch', async () => {
    state.jobs = [job('a'), job('b')]
    state.outcome = new Error('synthetic business failure')
    state.updateResponses = [{ data: null, error: null }, { data: { id: 'b' }, error: null }]
    const result = await processCustomerOperationJobs({ workerId: 'w', limit: 5 })
    expect(result.claimed).toBe(2)
    expect(result.errors).toHaveLength(2)
    expect(result.errors.some((error) => error.includes('customer_operation_job_lock_lost'))).toBe(true)
  })

  it('API-209: delivery_uncertain stored as needs_review is counted as needs review', async () => {
    state.jobs = [job('a')]
    state.outcome = { status: 'delivery_uncertain', result: { reason_code: 'delivery_uncertain' } }
    const result = await processCustomerOperationJobs({ workerId: 'w', limit: 5 })
    expect(state.updates[0].patch.status).toBe('needs_review')
    expect(result).toMatchObject({ claimed: 1, completed: 0, needsReview: 1, failed: 0 })
  })

  it('publishes the follow-up event after an acknowledged completion', async () => {
    state.jobs = [job('a')]
    const result = await processCustomerOperationJobs({ workerId: 'w', limit: 5 })
    expect(result).toMatchObject({ claimed: 1, completed: 1, errors: [] })
    expect(state.emitted).toEqual([expect.objectContaining({ eventType: 'operation.completed', idempotencyKey: 'operation-status:a:completed' })])
  })
})

describe('customer operation worker claiming', () => {
  it('API-205: claims a job only when a worker slot is free', async () => {
    state.jobs = [job('a'), job('b'), job('c'), job('d')]
    let release!: () => void
    state.gate = new Promise<void>((resolve) => { release = resolve })
    const run = processCustomerOperationJobs({ workerId: 'w', limit: 10 })
    await vi.waitFor(() => expect(state.started).toBe(3))
    // Three slots are busy: the fourth job is not claimed (no attempt charged).
    expect(state.claimCalls).toHaveLength(3)
    expect(state.claimCalls.every((call) => call.p_limit === 1)).toBe(true)
    expect(state.jobs.map((row) => row.id)).toEqual(['d'])
    release()
    const result = await run
    expect(result).toMatchObject({ claimed: 4, completed: 4 })
  })

  it('API-205: never claims more than the requested limit', async () => {
    state.jobs = [job('a'), job('b'), job('c')]
    const result = await processCustomerOperationJobs({ workerId: 'w', limit: 2 })
    expect(result.claimed).toBe(2)
    expect(state.jobs).toHaveLength(1)
  })

  it('API-207: reports exhausted jobs terminalized by the separate bounded step', async () => {
    state.terminalized = 7
    const result = await processCustomerOperationJobs({ workerId: 'w', limit: 5 })
    expect(result).toMatchObject({ claimed: 0, exhaustedTerminalized: 7 })
  })

  it('API-206: renews the token-bound heartbeat while a job runs', async () => {
    vi.useFakeTimers()
    try {
      state.jobs = [job('a')]
      let release!: () => void
      state.gate = new Promise<void>((resolve) => { release = resolve })
      const run = processCustomerOperationJobs({ workerId: 'w', limit: 1 })
      await vi.waitFor(() => expect(state.started).toBe(1))
      await vi.advanceTimersByTimeAsync(61_000)
      const heartbeats = state.updates.filter((update) => 'heartbeat_at' in update.patch && !('status' in update.patch))
      expect(heartbeats.length).toBeGreaterThanOrEqual(1)
      expect(heartbeats[0]).toMatchObject({ id: 'a', token: 'token-a' })
      release()
      await run
      const count = state.updates.length
      await vi.advanceTimersByTimeAsync(180_000)
      expect(state.updates).toHaveLength(count)
    } finally {
      vi.useRealTimers()
    }
  })
})
