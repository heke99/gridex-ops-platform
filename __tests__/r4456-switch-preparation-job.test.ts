// 24.2d. Real worker, preflight, readiness, scheduling and initial preparation.
// The SDK, worker identity, network registry, route, legal scope and wire producer
// are simulated. No transport is installed. SQL locking has a separate local test.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'
import type { JobRow } from '@/lib/customer-operations/automation.part-1'

const io = vi.hoisted(() => ({
  guard: vi.fn(), company: vi.fn(),
  db: null as unknown as FakeDb, rpc: vi.fn(), event: vi.fn(), produce: vi.fn(), coverage: vi.fn(),
  locks: new Map<string, string>(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: io.guard }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: io.company }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => io.db.client }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  from: (table: string) => io.db.client.from(table), rpc: io.rpc,
} }))
vi.mock('@/lib/operations/businessActions/supplierSwitchWorkerAuthority', () => ({
  authorizeSupplierSwitchWorkerJob: async (job: JobRow) => ({ actorUserId: job.created_by, companyId: job.company_id }),
  consumeSupplierSwitchWorkerAuthority: async (authority: { companyId: string }) => authority.companyId,
}))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: io.event }))
vi.mock('@/lib/website/customerApplicationWorkflowBridge', () => ({ transitionCorrelatedCustomerApplicationWorkflow: vi.fn() }))
vi.mock('@/lib/grid-owners/verification', () => ({ getGridOwnerVerification: async () => ({ canStartSupplierSwitch: true }) }))
vi.mock('@/lib/operations/switchLifecycleBlocks', async original => ({
  ...await original<typeof import('@/lib/operations/switchLifecycleBlocks')>(),
  findActiveSwitchLifecycleBlock: async () => null,
}))
vi.mock('@/lib/customer-operations/customerProcessRouteReadiness', () => ({
  evaluateCustomerProcessRouteReadiness: async () => ({ ready: true, blockers: [], warnings: [] }),
}))
vi.mock('@/lib/legal/authorizationChain', () => ({ verifyAuthorizationScopeCoverage: io.coverage }))
vi.mock('@/lib/masterdata/db', () => ({
  getCustomerSiteById: async () => io.db.tables.customer_sites[0],
  getMeteringPointById: async () => io.db.tables.metering_points.at(-1),
  getGridOwnerById: async () => null,
}))
vi.mock('@/lib/cis/db', () => ({ findOpenOutboundBySource: async () => io.db.tables.outbound_requests?.[0] ?? null }))
vi.mock('@/lib/ediel/orchestrator', () => ({
  prepareAndQueueEdielZ03: io.produce, prepareAndQueueEdielZ05: vi.fn(), prepareAndQueueEdielZ09: vi.fn(),
}))

import { prepareInitialSwitchEdielFromCustomerAction } from '@/app/admin/customers/[id]/switch-actions'
import { processSupplierSwitch } from '@/lib/customer-operations/automation.part-3'
import { ensureInitialSwitchEdielAutomation } from '@/lib/operations/edielAutomation'
import { checkSupplierSwitchReadiness } from '@/lib/customer-operations/switchReadiness'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyId = id(1), customerId = id(2), siteId = id(3), pointId = id(4), contractId = id(5)
const switchRequestId = id(6), actorUserId = id(7), powerId = id(8)
const now = '2026-10-06T12:00:00Z'
const job: JobRow = {
  id: id(9), company_id: companyId, customer_id: customerId, customer_site_id: siteId,
  metering_point_id: pointId, job_type: 'start_supplier_switch', status: 'running', priority: 30,
  idempotency_key: `supplier-switch:${customerId}:${siteId}`,
  payload: { supplier_switch_request_id: switchRequestId, contract_id: contractId },
  attempts: 1, max_attempts: 5, run_after: now, locked_at: now, lock_token: id(10),
  locked_by: 'local-worker', last_error: null, operation_id: id(11), created_by: actorUserId, result: {},
}
const request = () => io.db.tables.supplier_switch_requests[0]
const contract = () => io.db.tables.customer_contracts[0]
const prepare = (actor = actorUserId) => ensureInitialSwitchEdielAutomation({ actorUserId: actor, switchRequestId })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(now))
  vi.resetAllMocks()
  io.locks.clear()
  io.guard.mockResolvedValue({ userId: actorUserId, companyId })
  io.company.mockResolvedValue(companyId)
  const scope = { company_id: companyId, customer_id: customerId }
  const owner = { grid_owner_id: id(12), grid_area_code: 'STH', price_area_code: 'SE3' }
  const facility = '735999000000000001'
  io.db = createFakeDb({
    customers: [{ id: customerId, company_id: companyId, customer_type: 'private', status: 'active' }],
    customer_sites: [{ id: siteId, ...scope, ...owner, status: 'active', facility_id: facility,
      current_supplier_name: 'Provleverantör', move_in_date: null }],
    metering_points: [{ id: pointId, ...scope, ...owner, site_id: siteId, customer_site_id: siteId,
      status: 'active', meter_point_id: facility, ediel_metering_point_id: facility, created_at: '2026-09-01' }],
    powers_of_attorney: [{ id: powerId, ...scope, site_id: siteId, metering_point_id: pointId, contract_id: contractId,
      scope: 'supplier_switch', signed_scope_snapshot: ['supplier_switch'], status: 'signed',
      signed_at: '2026-09-01', valid_from: '2026-09-01', valid_to: null, created_at: '2026-09-01' }],
    supplier_switch_requests: [{ id: switchRequestId, ...scope, ...owner, site_id: siteId, customer_site_id: siteId,
      contract_id: contractId, customer_contract_id: contractId, metering_point_id: pointId, power_of_attorney_id: powerId,
      request_type: 'switch', status: 'queued', prodat_variant: 'L', requested_start_date: '2026-10-20',
      validation_snapshot: {}, lifecycle_blocked: false, outbound_z03_message_id: null }],
    customer_contracts: [{ id: contractId, ...scope, site_id: siteId, customer_site_id: siteId, metering_point_id: pointId,
      status: 'signed', signed_at: '2026-09-01', is_distance_agreement: false, requested_start_mode: 'earliest_possible',
      requested_start_date: '2026-10-20' }],
    customer_contract_lifecycle_readiness_v: [{ ...scope, customer_site_id: siteId, customer_contract_id: contractId,
      switch_ready: true, blockers: [], accepted_document_count: 5 }],
    outbound_requests: [{ id: id(13), ...scope, site_id: siteId, metering_point_id: pointId, attempts_count: 0,
      source_type: 'supplier_switch_request', source_id: switchRequestId, request_type: 'supplier_switch',
      operation_id: switchRequestId, status: 'queued', payload: { environment: 'production' } }],
  })
  io.db.unique.ediel_dedupe_keys = ['dedupe_key']
  io.coverage.mockResolvedValue({ covered: true, missing: [], schemaAvailable: true })
  io.produce.mockResolvedValue({ id: id(14), message_code: 'Z03', outbound_request_id: id(13) })
  io.rpc.mockImplementation(async (name: string, args: Record<string, string>) => {
    if (name === 'gridex_retry_switch_start_v1') {
      const revise = contract().requested_start_mode === 'earliest_possible' &&
        args.p_previous === request().requested_start_date && args.p_new === args.p_first
      if (revise) request().requested_start_date = args.p_new
      return { data: revise, error: null }
    }
    const key = args.p_lock_key
    if (name === 'gridex_acquire_automation_lock') {
      if (io.locks.has(key)) return { data: false, error: null }
      io.locks.set(key, args.p_lock_token)
      return { data: true, error: null }
    }
    if (name === 'gridex_release_automation_lock') {
      expect(io.locks.get(key)).toBe(args.p_lock_token)
      io.locks.delete(key)
      return { data: true, error: null }
    }
    throw new Error('Unexpected RPC ' + name)
  })
})
afterEach(() => vi.useRealTimers())

// Simulate the durable result of the producer, including all projections the
// real readSupplierSwitchDispatchReceipt independently verifies on a retry.
function committedOriginal() {
  const { tables } = io.db
  const outbound = tables.outbound_requests[0]
  const messageId = id(14), intentId = id(16)
  const raw = 'Synthetic original'
  const hash = createHash('sha256').update(raw).digest('hex')
  const delivery = { company_id: companyId, environment: 'production', customer_id: customerId,
    direction: 'outbound', message_family: 'PRODAT', message_code: 'Z03',
    outbound_request_id: outbound.id, route_profile_id: id(17), communication_route_id: id(18) }
  Object.assign(request(), { outbound_z03_message_id: messageId, status: 'prepared',
    lifecycle_block_id: null, paused_at: null })
  Object.assign(outbound, { status: 'prepared', communication_route_id: delivery.communication_route_id })
  tables.ediel_messages = [{ id: messageId, ...delivery, site_id: siteId, metering_point_id: pointId,
    switch_request_id: switchRequestId, source_operation_id: switchRequestId, intent_id: intentId,
    message_standard: 'edifact', status: 'queued', raw_payload: raw, immutable_payload_hash: hash, immutable_rendered_at: now }]
  tables.ediel_message_intents = [{ id: intentId, ...delivery, ediel_message_id: messageId,
    customer_site_id: siteId, supplier_switch_request_id: switchRequestId, operation_id: switchRequestId,
    validation_status: 'validated', render_status: 'rendered', requested_effective_date: request().requested_start_date,
    payload: { requestType: 'switch', transactionSubtype: 'L', reasonForTransaction: 'Z22', power_of_attorney_id: powerId } }]
  tables.ediel_outbox = [{ id: id(19), company_id: companyId, environment: 'production', status: 'queued',
    source_message_id: null, ediel_message_id: messageId, intent_id: intentId, route_profile_id: delivery.route_profile_id,
    lock_key: `outbound:${outbound.id}:${messageId}`, payload: { outboundRequestId: outbound.id },
    immutable_payload_hash: hash, attempts: 0, send_attempt_count: 0, current_send_attempt_id: null,
    locked_at: null, locked_by: null }]
}

describe('24.2d, från köad begäran till förberett Z03L', () => {
  it('det ordinarie jobbet använder avtalets punkt, även när en annan visas först', async () => {
    const points = io.db.tables.metering_points
    points.unshift({ ...points[0], id: id(15), created_at: '2026-10-01' })
    const result = await processSupplierSwitch(job)
    expect(result).toMatchObject({ status: 'completed', result: { supplier_switch_request_id: switchRequestId } })
    expect(io.produce).toHaveBeenCalledExactlyOnceWith({ actorUserId, switchRequestId })
    expect(io.coverage).toHaveBeenCalledWith(expect.objectContaining({ powerOfAttorneyId: powerId }))
    expect(io.db.tables.customer_operation_tasks ?? []).toHaveLength(0)
  })

  it('servern prövar samma avtal, mätpunkt och datum utan krav på inflytt', async () => {
    const points = io.db.tables.metering_points
    points.unshift({ ...points[0], id: id(15), created_at: '2026-10-01' })
    const result = await checkSupplierSwitchReadiness({ companyId, customerId, siteId, switchRequestId, dispatchQueuedSwitch: true })
    expect(result.blockers).toEqual([])
    expect(result.candidateMeteringPoint?.id).toBe(pointId)
    expect(result.siteReadiness?.issues).toEqual([])
  })

  it('en fullmakt för annat avtal ger uppgift i rätt bolag och länk till handlingarna', async () => {
    io.db.tables.powers_of_attorney[0].contract_id = id(15)
    expect(await processSupplierSwitch(job)).toMatchObject({ status: 'needs_review' })
    expect(io.db.tables.customer_operation_tasks).toContainEqual(expect.objectContaining({
      company_id: companyId, customer_id: customerId, site_id: siteId, task_type: 'power_of_attorney_missing',
    }))
    expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
      actionRequired: true, actionUrl: `/admin/customers/${customerId}?tab=authorization-documents`, message: expect.stringMatching(/fullmakt/i),
    }))
    expect(io.produce).not.toHaveBeenCalled()
  })

  it('ett äldre jobb väljer aldrig ett senare byte på samma anläggning', async () => {
    request().id = id(15)
    expect(await processSupplierSwitch(job)).toMatchObject({ status: 'needs_review' })
    expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ actionRequired: true, message: expect.stringMatching(/ärende|byte/) }))
    expect(io.produce).not.toHaveBeenCalled()
  })

  it.each(['jobb', 'knapp'])('snarast räknas om vid förberedelse via %s', async mode => {
    request().requested_start_date = contract().requested_start_date = '2026-10-19'
    if (mode === 'jobb') expect((await processSupplierSwitch(job)).status).toBe('completed')
    else expect((await prepare()).blocked).toBe(false)
    expect(io.rpc).toHaveBeenCalledWith('gridex_retry_switch_start_v1', expect.objectContaining({
      p_company: companyId, p_request: switchRequestId, p_contract: contractId, p_point: pointId,
      p_previous: '2026-10-19', p_new: '2026-10-20', p_confirmed_by: null,
    }))
    expect(request().requested_start_date).toBe('2026-10-20')
    expect(io.produce).toHaveBeenCalledOnce()
  })

  it('ett passerat kundval får en konkret åtgärd utan flytt av datum', async () => {
    request().requested_start_date = contract().requested_start_date = '2026-10-19'
    contract().requested_start_mode = 'specific_date'
    expect(await processSupplierSwitch(job)).toMatchObject({ status: 'needs_review' })
    expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
      actionRequired: true, message: expect.stringMatching(/2026-10-19.*2026-10-20/),
      actionUrl: expect.stringContaining(switchRequestId),
    }))
    expect(request().requested_start_date).toBe('2026-10-19')
    expect(io.produce).not.toHaveBeenCalled()
  })

  it('två samtidiga handläggare kan inte skapa två Z03', async () => {
    const result = await Promise.all([prepare(), prepare(id(17))])
    expect(result.filter(item => !item.blocked)).toHaveLength(1)
    expect(io.produce).toHaveBeenCalledOnce()
    expect(io.locks.size).toBe(0)
    expect(io.db.tables.supplier_switch_events.every(event => event.company_id === companyId)).toBe(true)
  })
})

it('knappen och arbetaren delar lås, ett upptaget jobb återupptas mot samma Z03', async () => {
  io.produce.mockImplementationOnce(async () => {
    const busy = await processSupplierSwitch(job)
    expect(busy).toMatchObject({ status: 'queued', result: { reason_code: 'supplier_switch_preparing' } })
    expect(busy.runAfter).toBeTruthy()
    committedOriginal()
    return io.db.tables.ediel_messages[0]
  })
  expect(await prepare()).toMatchObject({ blocked: false, alreadyQueued: false })
  expect(await processSupplierSwitch(job)).toMatchObject({ status: 'completed', result: { duplicate: true } })
  expect(await prepare(id(17))).toMatchObject({ blocked: false, alreadyQueued: true })
  expect(io.produce).toHaveBeenCalledOnce()
  expect(io.locks.size).toBe(0)
})

it('avbrott efter commit återläser köbevis och skapar inget nytt original', async () => {
  io.produce.mockImplementationOnce(async () => {
    committedOriginal()
    throw new Error('test: lost response')
  })
  await expect(processSupplierSwitch(job)).rejects.toThrow('lost response')
  expect(io.locks.size).toBe(0)
  expect(await processSupplierSwitch(job)).toMatchObject({ status: 'completed', result: { duplicate: true } })
  expect(io.produce).toHaveBeenCalledOnce()
})

it('osäker commit före sparat köbevis ger synlig uppgift, inga dubbletter eller påstådda utskick', async () => {
  io.produce.mockRejectedValueOnce(new Error('test: interrupted'))
  await expect(processSupplierSwitch(job)).rejects.toThrow('interrupted')
  expect(io.locks.size).toBe(0)
  expect(await processSupplierSwitch(job)).toMatchObject({ status: 'needs_review',
    result: { reason_code: 'supplier_switch_queue_commit_unconfirmed' } })
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
    actionUrl: `/admin/operations/switches/${switchRequestId}`, message: expect.stringMatching(/köpost/), actionRequired: true,
  }))
  expect(io.produce).toHaveBeenCalledOnce()
})

it('en äldre köpost utan styrkt miljö och ärendekoppling binds inte om', async () => {
  Object.assign(io.db.tables.outbound_requests[0], { operation_id: null, payload: {} })
  expect(await prepare()).toMatchObject({ blocked: true, alreadyQueued: false })
  expect(await processSupplierSwitch(job)).toMatchObject({
    status: 'needs_review', result: { reason_code: 'supplier_switch_outbound_unverified' },
  })
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.db.tables.outbound_requests[0]).toMatchObject({ operation_id: null, payload: {} })
})

it('ett Z03 utan köbekräftelse får inte räknas som redan köat', async () => {
  committedOriginal()
  io.db.tables.ediel_outbox = []
  expect(await prepare()).toMatchObject({ blocked: true, alreadyQueued: false })
  expect(io.produce).not.toHaveBeenCalled()
})

it('kundkortets knapp använder behörigt bolag och kontrollerar status på nytt', async () => {
  const form = new FormData()
  form.set('switch_request_id', switchRequestId)
  request().status = 'manual_followup_required'
  await expect(prepareInitialSwitchEdielFromCustomerAction(form)).rejects.toThrow(/status/)
  expect(io.produce).not.toHaveBeenCalled()
  request().status = 'queued'
  await prepareInitialSwitchEdielFromCustomerAction(form)
  expect(io.guard).toHaveBeenCalledWith(['switching.write'])
  expect(io.company).toHaveBeenCalledWith(companyId, { userId: actorUserId, companyId })
  expect(io.produce).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ actorUserId, switchRequestId }))
})

it('anslutningsfel vid läsning av låset avbryter före skrivning och går att prova om', async () => {
  io.rpc.mockRejectedValueOnce(new Error('test: lock unavailable'))
  await expect(prepare()).rejects.toThrow('lock unavailable')
  expect(io.db.writes).toHaveLength(0)
  expect(io.produce).not.toHaveBeenCalled()
  expect(await prepare()).toMatchObject({ blocked: false })
  expect(io.produce).toHaveBeenCalledOnce()
  expect(io.locks.size).toBe(0)
})

it('valt framtida datum flyttas inte till första tillåtna dag', async () => {
  request().requested_start_date = contract().requested_start_date = '2026-10-28'
  contract().requested_start_mode = 'specific_date'
  expect((await processSupplierSwitch(job)).status).toBe('completed')
  expect(io.rpc).not.toHaveBeenCalledWith('gridex_retry_switch_start_v1', expect.anything())
  expect(request().requested_start_date).toBe('2026-10-28')
  expect(io.produce).toHaveBeenCalledOnce()
})

it('valt datum före öppet sändfönster schemaläggs och knappen kan inte gå före', async () => {
  request().requested_start_date = contract().requested_start_date = '2027-12-07'
  contract().requested_start_mode = 'specific_date'
  const result = await processSupplierSwitch(job)
  expect(result).toMatchObject({ status: 'queued', result: { reason_code: 'supplier_switch_send_window_not_open' } })
  expect(Date.parse(result.runAfter!)).toBeGreaterThan(Date.parse(now))
  expect(await prepare()).toMatchObject({ blocked: true, alreadyQueued: false })
  expect(request().requested_start_date).toBe('2027-12-07')
  expect(io.produce).not.toHaveBeenCalled()
})

it('saknat avtal för det köade ärendet ersätts inte med ett annat för samma anläggning', async () => {
  contract().id = id(20)
  expect((await processSupplierSwitch(job)).status).toBe('needs_review')
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
    actionUrl: `/admin/customers/${customerId}?tab=contracts#contracts`, message: expect.stringMatching(/avtal/),
    actionRequired: true,
  }))
  expect(await prepare()).toMatchObject({ blocked: true })
  expect(io.produce).not.toHaveBeenCalled()
})
