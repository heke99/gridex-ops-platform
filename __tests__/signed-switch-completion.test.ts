// Real worker and receipt reader. The SDK and claimed-job identity are simulated.
import { beforeEach, expect, it, vi } from 'vitest'
import type { JobRow } from '@/lib/customer-operations/automation.part-1'

const io = vi.hoisted(() => ({
  authorize: vi.fn(), site: vi.fn(), open: vi.fn(), event: vi.fn(), dispatch: vi.fn(),
  send: vi.fn(), rpc: vi.fn(), from: vi.fn(), schedule: vi.fn(), readiness: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/operations/businessActions/supplierSwitchWorkerAuthority', () => ({ authorizeSupplierSwitchWorkerJob: io.authorize }))
vi.mock('@/lib/operations/businessActions/startSupplierSwitch', () => ({ startSupplierSwitchForWorker: io.dispatch }))
vi.mock('@/lib/ediel/outbox/sendOutboxItem', () => ({ sendOutboxItem: io.send }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: io.event }))
vi.mock('@/lib/operations/db', () => ({
  findCustomerSiteById: io.site, findOpenSupplierSwitchRequestForSite: io.open,
  listMeteringPointsForSite: async () => [], listPowersOfAttorneyByCustomerId: async () => [],
  createSupplierSwitchRequest: io.schedule, syncOperationTasksFromReadiness: vi.fn(),
}))
vi.mock('@/lib/operations/readiness', () => ({ evaluateSiteSwitchReadiness: io.readiness }))

import { processSupplierSwitch } from '@/lib/customer-operations/automation.part-3'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1), customer = id(2), site = id(3), point = id(4), contract = id(5), actor = id(6)
const owned = { company_id: company, customer_id: customer }
const origin = { ...owned, site_id: site, metering_point_id: point }
const at = '2026-02-01T10:00:00Z'
const job: JobRow = {
  ...owned, id: id(7), customer_site_id: site, metering_point_id: point,
  job_type: 'start_supplier_switch', status: 'running', priority: 25,
  idempotency_key: 'contract-signed:' + contract, payload: { trigger: 'contract_signed', contract_id: contract },
  result: {}, attempts: 3, max_attempts: 5, run_after: at, locked_at: at, locked_by: 'local',
  lock_token: id(8), last_error: null, created_by: actor, operation_id: id(9),
}
const hash = 'b'.repeat(64)
const request = id(10), z03 = id(11), z04 = id(12), period = id(13)
const receipt = { status: 'accepted_projection', environment: 'production', companyId: company, messageId: z03,
  attemptId: id(14), observedAt: at, authorizesProviderEntry: false, deliveryProven: false, originalHash: hash }
type Row = Record<string, unknown>
let tables: Record<string, Row[]>
let badRead = false

beforeEach(() => {
  vi.clearAllMocks()
  badRead = false
  io.authorize.mockResolvedValue({ actorUserId: actor })
  io.site.mockResolvedValue({ ...owned, id: site })
  io.open.mockResolvedValue(null)
  io.readiness.mockReturnValue({ candidateMeteringPointId: point, issues: [{ code: 'move_in_date_missing' }] })
  io.rpc.mockResolvedValue({ data: receipt, error: null, status: 200 })
  tables = {
    customer_operation_jobs: [{ ...structuredClone(job), created_at: '2026-01-29T10:00:00Z' }],
    customer_contracts: [{ ...origin, id: contract, customer_site_id: site, status: 'active', signed_at: at }],
    supplier_switch_requests: [{ ...origin, id: request, customer_site_id: site, contract_id: contract, customer_contract_id: contract,
      status: 'completed', completed_at: at, request_type: 'switch', process_type: 'supplier_switch_existing_site', lifecycle_blocked: false, paused_at: null,
      outbound_z03_message_id: z03, inbound_z04_message_id: z04, confirmed_start_date: '2026-02-01' }],
    customer_supply_periods: [{ ...owned, id: period, contract_id: contract, customer_contract_id: contract, metering_point_id: point,
      status: 'active', source: 'ediel_qualified_source', source_process: 'supplier_switch_confirmation',
      source_message_id: z04, source_switch_request_id: request, start_date: '2026-02-01', actual_start_date: '2026-02-01', market_start_at: at, market_end_at: null }],
    ediel_messages: [
      { ...origin, id: z03, switch_request_id: request, direction: 'outbound', message_family: 'PRODAT',
        message_code: 'Z03', status: 'sent', environment: 'production', immutable_payload_hash: hash },
      { ...origin, id: z04, switch_request_id: request, direction: 'inbound', message_family: 'PRODAT',
        message_code: 'Z04', status: 'parsed', related_message_id: null, environment: 'production' },
    ],
  }
  io.from.mockImplementation((table: string) => {
    const filters = new Map<string, unknown>()
    const rows = () => {
      expect(filters.get('company_id')).toBe(company)
      return tables[table].filter(row => Array.from(filters).every(([key, value]) => row[key] === value))
    }
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters.set(key, value); return query },
      or: () => query,
      maybeSingle: async () => ({ status: 200, error: null, data: rows()[0] ?? null }),
      limit: async (n: number) => ({ status: badRead ? 500 : 200, error: null, data: rows().slice(0, n) }),
    }
    return query
  })
})

function nothingNew() {
  expect(io.schedule).not.toHaveBeenCalled()
  expect(io.dispatch).not.toHaveBeenCalled()
  expect(io.send).not.toHaveBeenCalled()
}

it('två samtidiga omtag läser bara samma avslutade leverans', async () => {
  const outcome = { status: 'completed', result: { reason_code: 'signed_switch_already_completed', supplier_switch_request_id: request, supply_period_id: period } }
  expect(await Promise.all([processSupplierSwitch(job), processSupplierSwitch(job)])).toEqual([outcome, outcome])
  expect(io.authorize).toHaveBeenCalledTimes(2)
  expect(io.rpc).toHaveBeenCalledTimes(2)
  expect(io.rpc).toHaveBeenCalledWith('gridex_ediel_accepted_transport_projection_v1', {
    p_company_id: company, p_actor_user_id: actor, p_environment: 'production', p_message_id: z03,
  })
  expect(io.event).not.toHaveBeenCalled()
  nothingNew()
})

const deviations: Array<[string, number, Row]> = [
  ['customer_operation_jobs', 0, { lock_token: id(15) }],
  ['customer_operation_jobs', 0, { payload: { trigger: 'contract_signed', contract_id: id(15) } }],
  ['customer_operation_jobs', 0, { locked_by: 'other' }],
  ['customer_operation_jobs', 0, { created_at: '2026-03-01T10:00:00Z' }],
  ['customer_contracts', 0, { company_id: id(15) }],
  ['customer_contracts', 0, { status: 'expired' }],
  ['customer_contracts', 0, { customer_site_id: id(15) }],
  ['customer_contracts', 0, { signed_at: null }],
  ['supplier_switch_requests', 0, { customer_contract_id: id(15) }],
  ['supplier_switch_requests', 0, { customer_id: id(15) }],
  ['supplier_switch_requests', 0, { status: 'accepted' }],
  ['supplier_switch_requests', 0, { lifecycle_blocked: true }],
  ['supplier_switch_requests', 0, { inbound_z04_message_id: null }],
  ['customer_supply_periods', 0, { status: 'ended' }],
  ['customer_supply_periods', 0, { contract_id: id(15) }],
  ['customer_supply_periods', 0, { source_message_id: id(15) }],
  ['customer_supply_periods', 0, { source: 'manual' }],
  ['customer_supply_periods', 0, { market_end_at: at }],
  ['customer_supply_periods', 0, { actual_start_date: '2026-02-15' }],
  ['customer_supply_periods', 0, { metering_point_id: id(15) }],
  ['ediel_messages', 0, { customer_id: id(15) }],
  ['ediel_messages', 0, { status: 'queued' }],
  ['ediel_messages', 1, { company_id: id(15) }],
  ['ediel_messages', 1, { environment: 'test' }],
  ['ediel_messages', 1, { message_code: 'Z05' }],
  ['ediel_messages', 1, { related_message_id: id(15) }],
  ['ediel_messages', 1, { metering_point_id: id(15) }],
]
it.each(deviations)('stoppar avvikelse i %s[%i] %j', async (table, index, change) => {
  Object.assign(tables[table][index], change)
  expect(await processSupplierSwitch(job)).toMatchObject({ status: 'needs_review', result: { reason_code: 'supplier_switch_reconcile_changed' } })
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ companyId: company, customerId: customer, actionRequired: true }))
  expect(io.rpc).not.toHaveBeenCalled()
  nothingNew()
})

it.each(['customer_supply_periods', 'supplier_switch_requests'])('avvisar dubbla kvitton i %s', async table => {
  tables[table].push({ ...tables[table][0], id: id(15) })
  expect((await processSupplierSwitch(job)).status).toBe('needs_review')
  nothingNew()
})

it.each([null, { ...receipt, originalHash: 'c'.repeat(64) }, { ...receipt, deliveryProven: true }])('avvisar fel transportkvitto %#', async data => {
  io.rpc.mockResolvedValue({ data, error: null, status: 200 })
  expect((await processSupplierSwitch(job)).status).toBe('needs_review')
  nothingNew()
})

it('avbryter vid nekad behörighet, läsfel eller fel bolag i kvittot', async () => {
  io.authorize.mockRejectedValueOnce(new Error('forbidden'))
  await expect(processSupplierSwitch(job)).rejects.toThrow('forbidden')
  expect(io.from).not.toHaveBeenCalled()
  badRead = true
  await expect(processSupplierSwitch(job)).rejects.toThrow('signed_switch_receipt_unavailable')
  badRead = false
  io.rpc.mockResolvedValue({ data: { ...receipt, companyId: id(15) }, error: null, status: 200 })
  await expect(processSupplierSwitch(job)).rejects.toThrow('ediel_accepted_projection_result_invalid')
  nothingNew()
})
