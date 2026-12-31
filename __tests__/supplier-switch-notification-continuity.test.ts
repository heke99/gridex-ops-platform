import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { applyInboundBusinessStateMachine } from '@/lib/ediel/flows/inboundBusinessStateMachineLegacy'

const io = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), event: vi.fn(), workflow: vi.fn(), send: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event }))
vi.mock('@/lib/website/customerApplicationWorkflowBridge', () => ({ transitionCorrelatedCustomerApplicationWorkflow: io.workflow }))
vi.mock('@/lib/email/emailEvents', () => ({ triggerEmailEvent: io.send }))

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const commit = { customerId: id(1), siteId: id(2), meteringPointId: id(3), switchRequestId: id(4), supplyPeriodId: id(5) }
const company = id(6), source = id(7), contract = id(8), actorUserId = id(9)
const date = '2027-01-01'
const message = {
  id: source, company_id: company, customer_id: commit.customerId, site_id: commit.siteId, metering_point_id: null,
  switch_request_id: null, direction: 'inbound', message_family: 'PRODAT', message_code: 'Z04', raw_payload: null,
  parsed_payload: { subtype: 'L', contract_id: id(21), start_date: '2026-10-01', metering_point_id: id(22) },
} as unknown as EdielMessageRow

type Row = Record<string, unknown>
let rows: Record<string, Row[]>
let unscoped: string[]
const applied = { applied: true, commits: [commit], periods: [{ id: commit.supplyPeriodId, status: 'confirmed_by_grid_owner' }] }

beforeEach(() => {
  vi.clearAllMocks()
  unscoped = []
  const own = { company_id: company, customer_id: commit.customerId, metering_point_id: commit.meteringPointId,
    contract_id: contract, customer_contract_id: contract }
  rows = {
    supplier_switch_requests: [{ ...own, id: commit.switchRequestId, status: 'accepted', site_id: commit.siteId,
      customer_site_id: commit.siteId, inbound_z04_message_id: source, confirmed_start_date: date }],
    customer_supply_periods: [{ ...own, id: commit.supplyPeriodId, start_date: date, status: 'confirmed_by_grid_owner',
      source_message_id: source, source_switch_request_id: commit.switchRequestId, source: 'ediel_qualified_source',
      source_process: 'supplier_switch_confirmation' }],
    customer_operation_jobs: [],
  }
  io.rpc.mockResolvedValue({ data: applied, error: null })
  // Exercise the real job writer including its replay key. No transport is installed.
  io.from.mockImplementation((table: string) => {
    const filters = new Map<string, unknown>()
    let insert: Row | undefined
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters.set(key, value); return query },
      maybeSingle: async () => {
        if (filters.get('company_id') !== company) unscoped.push(table)
        const found = rows[table].filter(r => [...filters].every(([key, value]) => r[key] === value))
        return { data: found[0] ?? null, error: found.length > 1 ? new Error('ambiguous') : null, status: 200 }
      },
      insert: (row: Row) => { insert = row; return query },
      single: async () => {
        if (!insert || table !== 'customer_operation_jobs') throw new Error('unexpected write')
        if (rows[table].some(r => r.company_id === insert?.company_id && r.idempotency_key === insert?.idempotency_key)) {
          return { error: { code: '23505' }, data: null }
        }
        const data = { ...insert, id: id(12) }
        rows[table].push(data)
        return { data, error: null }
      },
    }
    return query
  })
})

function receive(changes: Partial<EdielMessageRow> = {}) {
  return applyInboundBusinessStateMachine({ actorUserId, message: { ...message, ...changes } })
}

it('queues one confirmed notice from the committed Z04 even when the message lacks the point', async () => {
  const prior = structuredClone(message)
  const result = await Promise.all([receive(), receive({ metering_point_id: commit.meteringPointId })])
  io.rpc.mockResolvedValueOnce({ data: { ...applied, idempotent: true }, error: null })
  expect(await receive()).toEqual(result[0])
  expect(result[0]).toMatchObject({ outcome: 'supplier_switch_accepted', reviewRequired: false,
    updated: ['supplier_switch_requests', 'customer_supply_periods'] })
  expect(result[1]).toEqual(result[0])
  expect(message).toEqual(prior)
  expect(io.rpc.mock.calls).toEqual(Array(3).fill(['ediel_apply_supply_source_v1',
    { p_company_id: company, p_source_message_id: source, p_actor_user_id: actorUserId }]))
  const eventId = 'ediel:' + source + ':supplier_switch_accepted'
  expect(rows.customer_operation_jobs).toHaveLength(1)
  expect(rows.customer_operation_jobs[0]).toMatchObject({
    company_id: company, customer_id: commit.customerId, customer_site_id: commit.siteId, metering_point_id: commit.meteringPointId,
    job_type: 'dispatch_lifecycle_notification', status: 'queued', idempotency_key: 'lifecycle_notification:' + eventId + ':switch.confirmed',
    payload: { event_type: 'supplier_switch.accepted', source_event_id: eventId, contract_id: contract,
      payload: { ediel_message_id: source, supplier_switch_request_id: commit.switchRequestId, start_date: date } },
  })
  expect(unscoped).toEqual([])
  expect(io.send).not.toHaveBeenCalled()
})

it.each([
  { company_id: id(99) }, { customer_id: id(99) }, { site_id: id(99) }, { metering_point_id: id(99) },
  { switch_request_id: id(99) }, { id: id(99) },
])('does not notify a mismatched Z04 %j', async changes => {
  expect((await receive(changes)).outcome).toBe('supplier_switch_accepted')
  expect(rows.customer_operation_jobs).toEqual([])
})

it.each([
  ['customer_supply_periods', { company_id: id(99) }],
  ['customer_supply_periods', { customer_id: id(99) }],
  ['customer_supply_periods', { source_message_id: id(99) }],
  ['customer_supply_periods', { source_switch_request_id: id(99) }],
  ['customer_supply_periods', { source: 'manual' }],
  ['customer_supply_periods', { metering_point_id: id(99) }],
  ['customer_supply_periods', { contract_id: id(99), customer_contract_id: id(99) }],
  ['customer_supply_periods', { customer_contract_id: id(99) }],
  ['customer_supply_periods', { status: 'cancelled' }],
  ['supplier_switch_requests', { site_id: id(99) }],
  ['supplier_switch_requests', { status: 'cancelled' }],
  ['supplier_switch_requests', { inbound_z04_message_id: id(99) }],
  ['supplier_switch_requests', { confirmed_start_date: '2027-01-02' }],
] as const)('holds only the notice for inconsistent %s %j', async (table, change) => {
  Object.assign(rows[table][0], change)
  expect((await receive()).outcome).toBe('supplier_switch_accepted')
  expect(rows.customer_operation_jobs).toEqual([])
})

it('does not guess between committed points or derive a recipient from mutable input', async () => {
  for (const commits of [[], [commit, { ...commit, meteringPointId: id(99), switchRequestId: id(100) }]]) {
    io.rpc.mockResolvedValueOnce({ data: { ...applied, commits }, error: null })
    expect((await receive()).outcome).toBe('supplier_switch_accepted')
  }
  expect(rows.customer_operation_jobs).toEqual([])
})

it('keeps the original outcome and observer when the notice proof cannot be read', async () => {
  const observed = vi.fn()
  io.from.mockImplementationOnce(() => { throw new Error('local read unavailable') })
  const result = await applyInboundBusinessStateMachine({ message, actorUserId, onSourceSwitchCommitted: observed })
  expect(result.outcome).toBe('supplier_switch_accepted')
  expect(observed).toHaveBeenCalledExactlyOnceWith({ switchRequestId: commit.switchRequestId, supplyPeriodId: commit.supplyPeriodId,
    message: { ...message, metering_point_id: commit.meteringPointId } })
  expect(rows.customer_operation_jobs).toEqual([])
  expect(io.send).not.toHaveBeenCalled()
})
