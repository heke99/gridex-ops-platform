import { beforeEach, describe, expect, it, vi } from 'vitest'

// finding: GDPR-RESTRICT-03 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// Kundautomationens jobb (bakgrundsjobb) stoppas för en kund med begränsning
// av behandling (art. 18) innan något affärssteg körs; jobbet väntar på
// manuell granskning och ingen följdhändelse publiceras. Går kontrollen inte
// att göra körs jobbet inte (nytt försök senare).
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
  restricted: false as boolean,
  restrictionError: null as null | { message: string },
  restrictionCalls: [] as Row[],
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
        if (name === 'gridex_customer_processing_restricted_v1') {
          state.restrictionCalls.push(args)
          return state.restrictionError ? { data: null, error: state.restrictionError } : { data: state.restricted, error: null }
        }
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
  state.restricted = false
  state.restrictionError = null
  state.restrictionCalls = []
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe('GDPR-RESTRICT-03: bakgrundsjobb för en begränsad kund', () => {
  it('stoppar jobbet före affärssteget och lämnar det för granskning utan följdhändelse', async () => {
    state.jobs = [job('a')]
    state.restricted = true
    const result = await processCustomerOperationJobs({ workerId: 'w', limit: 5 })
    expect(state.started).toBe(0)
    expect(state.restrictionCalls).toEqual([{ p_company_id: '11111111-1111-4111-8111-111111111111',
      p_customer_id: '22222222-2222-4222-8222-222222222222', p_operation: 'background_jobs' }])
    expect(state.updates).toHaveLength(1)
    expect(state.updates[0].patch).toMatchObject({ status: 'needs_review', stale_reason: 'customer_processing_restricted',
      result: expect.objectContaining({ reason_code: 'customer_processing_restricted' }) })
    expect(state.emitted).toEqual([])
    expect(result).toMatchObject({ claimed: 1, needsReview: 1 })
  })

  it('kör jobbet som vanligt när kunden inte är begränsad', async () => {
    state.jobs = [job('b')]
    await processCustomerOperationJobs({ workerId: 'w', limit: 5 })
    expect(state.started).toBe(1)
    expect(state.emitted).toHaveLength(1)
  })

  it('kör inte jobbet när kontrollen misslyckas', async () => {
    state.jobs = [job('c')]
    state.restrictionError = { message: 'connection reset' }
    await processCustomerOperationJobs({ workerId: 'w', limit: 5 })
    expect(state.started).toBe(0)
    expect(state.emitted).toEqual([])
    expect(state.updates[0]?.patch).toMatchObject({ status: 'queued' })
  })
})
