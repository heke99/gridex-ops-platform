// 24.2d. Real worker, preflight, readiness, scheduling and initial preparation.
// The SDK, worker identity, network registry, route, legal scope and wire producer
// are simulated. No transport is installed. SQL locking has a separate local test.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'
import type { JobRow } from '@/lib/customer-operations/automation.part-1'

const io = vi.hoisted(() => ({
  send: vi.fn(), claim: vi.fn(), guard: vi.fn(), company: vi.fn(), authorize: vi.fn(), basis: vi.fn(),
  db: null as unknown as FakeDb, rpc: vi.fn(), event: vi.fn(), produce: vi.fn(), coverage: vi.fn(),
  owner: vi.fn(), locks: new Map<string, string>(),
}))
vi.mock('@/lib/ediel/outbox/claimOutboxItems', () => ({ claimEdielOutboxItem: io.claim }))
vi.mock('@/lib/ediel/outbox/sendOutboxItem', () => ({ sendOutboxItem: io.send }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: io.guard }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: io.company }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => io.db.client }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  auth: { getUser: async () => ({ data: { user: null }, error: null }) },
  from: (table: string) => io.db.client.from(table), rpc: io.rpc,
} }))
vi.mock('@/lib/operations/businessActions/supplierSwitchWorkerAuthority', () => ({
  authorizeSupplierSwitchWorkerJob: io.authorize,
  consumeSupplierSwitchWorkerAuthority: async (authority: { companyId: string }) => authority.companyId,
}))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: io.event }))
vi.mock('@/lib/gdpr/restriction', () => ({ isCustomerProcessingRestricted: async () => false, CUSTOMER_PROCESSING_RESTRICTED: 'restricted' }))
vi.mock('@/lib/website/customerApplicationWorkflowBridge', () => ({ transitionCorrelatedCustomerApplicationWorkflow: vi.fn() }))
vi.mock('@/lib/grid-owners/verification', () => ({ getGridOwnerVerification: io.owner }))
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
vi.mock('@/lib/ediel/production/switchBasisPreflight', () => ({ assertSwitchBasisAvailable: io.basis }))
vi.mock('@/lib/ediel/orchestrator', () => ({
  prepareAndQueueEdielZ03: io.produce, prepareAndQueueEdielZ05: vi.fn(), prepareAndQueueEdielZ09: vi.fn(),
}))

import { heldBasisMessage, registeredBasisText } from '@/lib/ediel/production/registeredBasisText'
import { prepareInitialSwitchEdielFromCustomerAction } from '@/app/admin/customers/[id]/switch-actions'
import { dispatchSignedSwitch } from '@/lib/customer-operations/signedSwitchDispatch'
import { processCustomerOperationJobs, processSupplierSwitch } from '@/lib/customer-operations/automation.part-3'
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
  payload: { requestedFrom: 'customer_card_normal_switch', supplier_switch_request_id: switchRequestId, contract_id: contractId },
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
  io.owner.mockResolvedValue({ canStartSupplierSwitch: true })
  io.locks.clear()
  io.guard.mockResolvedValue({ userId: actorUserId, companyId })
  io.company.mockResolvedValue(companyId)
  io.authorize.mockResolvedValue({ actorUserId, companyId })
  const scope = { company_id: companyId, customer_id: customerId }
  const owner = { grid_owner_id: id(12), grid_area_code: 'STH', price_area_code: 'SE3' }
  const facility = '735999000000000006'
  io.db = createFakeDb({
    companies: [{ id: companyId, operating_environment: 'test' }],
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
      operation_id: switchRequestId, status: 'queued', payload: { environment: 'test' } }],
  })
  io.db.unique.ediel_dedupe_keys = ['dedupe_key']
  io.coverage.mockResolvedValue({ covered: true, missing: [], schemaAvailable: true })
  io.produce.mockResolvedValue({ id: id(14), message_code: 'Z03', outbound_request_id: id(13) })
  io.rpc.mockImplementation(async (name: string, args: Record<string, string>) => {
    if (name === 'gridex_manual_supplier_start_floor_v1') return { data: null, error: null }
    if (name === 'gridex_z03_automation_contract_v1') return { data: false, error: null }
    if (name === 'gridex_claim_signed_switch_job_v1') {
      const row = io.db.tables.customer_operation_jobs[0]
      if (row.status !== 'queued') return { data: [], error: null }
      Object.assign(row, { status: 'running', locked_by: args.p_worker_id, attempts: 1 })
      return {data: [structuredClone(row)], error: null}
    }
    if (name === 'gridex_terminalize_exhausted_customer_operation_jobs') return { data: 0, error: null }
    if (name === 'gridex_claim_customer_operation_jobs') return { data: structuredClone(io.db.tables.customer_operation_jobs), error: null }
    if (name === 'gridex_ediel_accepted_transport_projection_v1') return { data: null, error: null }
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
  const delivery = { company_id: companyId, environment: 'test', customer_id: customerId,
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
  tables.ediel_outbox = [{ id: id(19), company_id: companyId, environment: 'test', status: 'queued',
    source_message_id: null, ediel_message_id: messageId, intent_id: intentId, route_profile_id: delivery.route_profile_id,
    lock_key: `outbound:${outbound.id}:${messageId}`, payload: { outboundRequestId: outbound.id },
    immutable_payload_hash: hash, attempts: 0, send_attempt_count: 0, current_send_attempt_id: null,
    locked_at: null, locked_by: null }]
}

describe('24.2d, från köad begäran till förberett Z03L', () => {
  for (const queued of [true, false]) {
    it.each(['supplier_switch', 'move_in', 'move_out', 'takeover'])(
      `följer process på exakt avtal även om flyttdatum saknas, köat ärende=${queued}, %s`, async process => {
        contract().metadata = { process_type: process }
        if (!queued) io.db.tables.supplier_switch_requests = []
        io.owner.mockResolvedValue({ canStartSupplierSwitch: false })
        const input = queued ? job : { ...job, payload: { contract_id: contractId } }
        expect(await processSupplierSwitch(input)).toMatchObject({ status: 'needs_review' })
        expect(io.owner).toHaveBeenCalledWith(id(12), companyId, { environment: 'company', normalSwitch: process === 'supplier_switch' })
        expect(io.produce).not.toHaveBeenCalled()
      })
  }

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

  it.each(['manual_followup_required', 'cancellation_requested', 'submitted'])(
    'kundkortets köade start blir inte en annan åtgärd när status ändras till %s', async status => {
      request().status = status
      expect(await processSupplierSwitch(job)).toMatchObject({
        status: 'needs_review', result: { reason_code: 'supplier_switch_reconcile_changed' },
      })
      expect(io.produce).not.toHaveBeenCalled()
      expect(io.rpc).not.toHaveBeenCalled()
    },
  )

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
    expect(busy).toMatchObject({ status: 'queued', result: { reason_code: 'automation_already_running' } })
    expect(Date.parse(busy.runAfter!)).toBeGreaterThan(Date.parse(now) + 300_000)
    expect(await processSupplierSwitch({ ...job, attempts: job.max_attempts })).toMatchObject({
      status: 'needs_review', result: { reason_code: 'automation_already_running' },
    })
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
    status: 'needs_review', result: { reason_code: 'switch_outbound_owned_operation_required' },
  })
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.db.tables.outbound_requests[0]).toMatchObject({ operation_id: null, payload: {} })
})

it('ett Z03 utan köbekräftelse får inte räknas som redan köat', async () => {
  committedOriginal()
  io.db.tables.ediel_outbox = []
  expect(await prepare()).toMatchObject({ blocked: true, alreadyQueued: false })
  expect(io.rpc).toHaveBeenCalledWith('gridex_ediel_accepted_transport_projection_v1',
    expect.objectContaining({ p_actor_user_id: actorUserId, p_company_id: companyId, p_message_id: id(14) }))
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

it('ärendets fullmakt kan inte bytas ut tyst mot en annan giltig fullmakt', async () => {
  request().power_of_attorney_id = id(20)
  expect((await processSupplierSwitch(job)).status).toBe('needs_review')
  expect(await prepare()).toMatchObject({ blocked: true })
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
    actionUrl: `/admin/customers/${customerId}?tab=authorization-documents`, message: expect.stringMatching(/fullmakt/),
  }))
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.coverage).not.toHaveBeenCalled()
})

it('snarast med höjd avtalsgräns går inte vidare på tidigare sparat datum', async () => {
  contract().calculated_earliest_start_date = '2026-10-24'
  expect((await processSupplierSwitch(job)).status).toBe('needs_review')
  expect(await prepare()).toMatchObject({ blocked: true })
  expect(io.produce).not.toHaveBeenCalled()
  expect(request().requested_start_date).toBe('2026-10-20')
})

it.each(['behörig', 'ej godkänd', 'behörighet saknas'])('ordinarie kökörning med %s aktör', async scenario => {
  io.db.tables.customer_sites[0].address_hash = 'local-address'
  io.db.tables.customer_operation_jobs = [{ ...job, attempts: job.max_attempts,
    request_snapshot: { address_hash: 'local-address' } }]
  const reason = scenario === 'ej godkänd' ? 'ediel_tenant_actor_forbidden' : 'supplier_switch_worker_scope_forbidden'
  if (scenario !== 'behörig') io.authorize.mockRejectedValueOnce(new Error(reason))
  const result = await processCustomerOperationJobs({ workerId: 'local-worker', limit: 1 })
  expect(io.authorize).toHaveBeenCalledOnce()
  const stored = io.db.tables.customer_operation_jobs[0]
  if (scenario === 'behörig') {
    expect(result).toMatchObject({ claimed: 1, completed: 1, failed: 0 })
    expect(stored.status).toBe('completed')
    expect(io.produce).toHaveBeenCalledOnce()
  } else {
    expect(result).toMatchObject({ claimed: 1, completed: 0, failed: 1 })
    expect(stored).toMatchObject({ status: 'failed', last_error: reason })
    expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
      status: 'failed', message: expect.stringMatching(/medlemskap/), actionUrl: `/admin/companies/${companyId}/users`,
    }))
    expect(io.produce).not.toHaveBeenCalled()
  }
})

it.each([
  ['customer_masterdata_source_held', 'contract_check_signature', /Signaturen/],
  ['customer_masterdata_source_held', 'contract_check_dispute', /tvistig/],
  ['customer_masterdata_source_held', 'source_qualified_customer_identity_registered_address_at_requested_time', /namn.*adress/],
  ['prodat_new_agreement_requested_method_held', 'unique_authentic_new_agreement_requested_method_declaration', /mätmetod/],
] as const)('saknat underlag %s visar rätt avtalsoriginal och lämnar möjlighet att förbereda vid komplettering',
  async (code, missing, explanation) => {
    io.db.tables.customer_sites[0].address_hash = 'local-address'
    io.db.tables.customer_operation_jobs = [{ ...job, request_snapshot: { address_hash: 'local-address' } }]
    io.basis.mockRejectedValueOnce(new Error(heldBasisMessage(code, [missing])))
    expect(await processCustomerOperationJobs({ workerId: 'local-worker', limit: 1 }))
      .toMatchObject({ claimed: 1, needsReview: 1, failed: 0 })
    expect(io.basis).toHaveBeenCalledWith({ companyId, contractId, actorUserId, customerId, siteId,
      meteringPointId: pointId, environment: 'test', requestedStartDate: '2026-10-20' })
    expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
      status: 'needs_review', message: expect.stringMatching(explanation), actionRequired: true,
      actionUrl: `/admin/ediel/contract-originals?contractId=${contractId}`,
    }))
    expect(io.db.tables.customer_operation_jobs[0].result).toMatchObject({
      reason_code: code, supplier_switch_request_id: switchRequestId, blocker_reason: expect.stringMatching(explanation),
    })
    expect(io.db.tables.ediel_dedupe_keys ?? []).toHaveLength(0)
    expect(io.produce).not.toHaveBeenCalled()
    expect(io.locks.size).toBe(0)
    expect((await processSupplierSwitch(job)).status).toBe('completed')
    expect(io.produce).toHaveBeenCalledOnce()
  })

it.each([
  'contract_billing_address_incomplete', 'contract_billing_address_too_long',
  'contract_invoicee_identity_missing', 'invoicee_id_is_customers', 'invoicee_name_too_long', 'invoicee_not_sendable',
])('fakturauppgift %s ger direkt ett ärende på bytet utan tekniskt omtag', async missing => {
  io.db.tables.customer_sites[0].address_hash = 'local-address'
  io.db.tables.customer_operation_jobs = [{
    ...job, request_snapshot: { address_hash: 'local-address' },
    idempotency_key: `contract-signed:${contractId}`, payload: { trigger: 'contract_signed', contract_id: contractId },
  }]
  io.basis.mockRejectedValueOnce(new Error(heldBasisMessage('prodat_invoicee_held', [missing])))
  expect(await processCustomerOperationJobs({ workerId: 'local-worker', limit: 1 }))
    .toMatchObject({ claimed: 1, needsReview: 1, failed: 0 })
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
    companyId, customerId, actionRequired: true, status: 'needs_review', message: expect.stringMatching(/faktura/i),
    actionUrl: `/admin/operations/switches/${switchRequestId}`,
  }))
  expect(io.db.tables.customer_operation_jobs[0].result).toMatchObject({
    reason_code: 'prodat_invoicee_held', supplier_switch_request_id: switchRequestId,
  })
  expect(io.db.tables.ediel_dedupe_keys ?? []).toHaveLength(0)
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.locks.size).toBe(0)
})

it('okända fel och databasfel om fakturamottagare behåller ordinarie felhantering', async () => {
  const reason = heldBasisMessage('prodat_invoicee_held', ['contract_billing_address_incomplete'])
  for (const error of [new Error('prodat_invoicee_held:unknown'), new Error(reason + ' extra'),
    new Error(heldBasisMessage('prodat_invoicee_held', ['contract_check_signature'])),
    Object.assign(new Error(reason), { code: '40001' })]) {
    io.basis.mockRejectedValueOnce(error)
    await expect(processSupplierSwitch(job)).rejects.toBe(error)
    expect(io.locks.size).toBe(0)
  }
  expect(io.produce).not.toHaveBeenCalled()
})

it.each([
  'registered_brp_missing', 'registered_brp_conflict', 'registered_brp_not_approved',
  'registered_brp_revoked', 'registered_brp_outside_period', 'registered_brp_wrong_grid_area',
  'registered_brp_wrong_direction', 'registered_brp_wrong_grid_owner', 'registered_brp_market_registry_changed',
])('bolagets balansansvar, %s, stoppar signeringsjobbet direkt och visar registret även efter omklick', async missing => {
  const receipt = { company_id: companyId, customer_id: customerId, contract_id: contractId, request_id: id(23) }
  io.db.tables.customer_sites[0].address_hash = 'local-address'
  io.db.tables.customer_operation_jobs = [{
    ...job, status: 'queued', attempts: 0, request_snapshot: { address_hash: 'local-address' },
    idempotency_key: `contract-signed:${contractId}`,
    payload: { trigger: 'contract_signed', contract_id: contractId, signature_request_id: receipt.request_id },
  }]
  const code = 'prodat_new_agreement_brp_held'
  const message = registeredBasisText([missing])
  expect(message).not.toBe('')
  io.basis.mockRejectedValueOnce(new Error(heldBasisMessage(code, [missing])))
  await Promise.all([dispatchSignedSwitch(receipt), dispatchSignedSwitch(receipt)])
  expect(io.db.tables.customer_operation_jobs[0].status).toBe('needs_review')
  await dispatchSignedSwitch(receipt)
  expect(io.basis).toHaveBeenCalledExactlyOnceWith({ companyId, contractId, actorUserId, customerId, siteId,
    meteringPointId: pointId, environment: 'test', requestedStartDate: '2026-10-20' })
  expect(io.db.tables.customer_operation_jobs[0]).toMatchObject({
    status: 'needs_review', attempts: 1, locked_by: null, lock_token: null, last_error: null,
    result: { reason_code: code, source_reason_code: missing, supplier_switch_request_id: switchRequestId, blocker_reason: message },
  })
  const event = { companyId, customerId, status: 'needs_review', message,
    actionUrl: `/admin/ediel/signed-brp-declarations?companyId=${companyId}#balansansvariga` }
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
    ...event, eventType: 'supplier_switch.blocked', actionRequired: true, idempotencyKey: `supplier-switch-review:${job.id}:${code}`,
  }))
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ ...event, eventType: 'operation.needs_review', actionRequired: false }))
  expect(io.event.mock.calls.filter(([e]) => e.status === 'needs_review' && e.actionRequired !== false)).toHaveLength(1)
  expect(io.db.tables.ediel_dedupe_keys ?? []).toHaveLength(0)
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.claim).not.toHaveBeenCalled()
  expect(io.send).not.toHaveBeenCalled()
  expect(io.locks.size).toBe(0)
})

it('andra fel om balansansvar och kodade databasfel behåller ordinarie felhantering', async () => {
  const code = 'prodat_new_agreement_brp_held'
  const reason = heldBasisMessage(code, ['registered_brp_missing'])
  for (const error of [new Error(code + ':unknown'), new Error(code + ':registered_brp_missing'),
    new Error(reason + ' extra'), new Error(heldBasisMessage(code, ['registered_brp_missing', 'unknown'])),
    new Error(heldBasisMessage(code, ['registered_brp_point_direction_unknown'])),
    new Error(heldBasisMessage(code, ['registered_brp_signed_contract_scope'])),
    new Error(heldBasisMessage(code, ['contract_check_signature'])), Object.assign(new Error(reason), { code: '40001' })]) {
    io.basis.mockRejectedValueOnce(error)
    await expect(processSupplierSwitch(job)).rejects.toBe(error)
    expect(io.locks.size).toBe(0)
  }
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.event).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'needs_review' }))
})

it.each(['company_id', 'customer_id'])('annan tillhörighet för %s leder aldrig till bolagets balansregister', async key => {
  io.basis.mockRejectedValueOnce(new Error(heldBasisMessage('prodat_new_agreement_brp_held', ['registered_brp_missing'])))
  expect(await processSupplierSwitch({ ...job, [key]: id(25) })).toMatchObject({
    status: 'failed', result: { reason: 'site_not_found_or_wrong_tenant' },
  })
  expect(io.basis).not.toHaveBeenCalled()
  expect(io.event).not.toHaveBeenCalled()
  expect(io.produce).not.toHaveBeenCalled()
})

it.each(['contract-signed', 'customer_card'])('%s först av två samtidiga jobb ger ett enda Z03', async first => {
  const signed: JobRow = { ...job, id: id(22), operation_id: id(23), metering_point_id: null,
    idempotency_key: `contract-signed:${contractId}`, payload: { trigger: 'contract_signed', contract_id: contractId } }
  const [winner, retry] = first === 'contract-signed' ? [signed, job] : [job, signed]
  io.produce.mockImplementationOnce(async () => {
    expect(await processSupplierSwitch(retry)).toMatchObject({
      status: 'queued', result: { reason_code: 'automation_already_running' },
    })
    expect(request().operation_id).toBe(winner.operation_id)
    committedOriginal()
    return io.db.tables.ediel_messages[0]
  })
  expect((await processSupplierSwitch(winner)).status).toBe('completed')
  expect(await processSupplierSwitch(retry)).toMatchObject({ status: 'completed', result: { duplicate: true } })
  expect(request().operation_id).toBe(winner.operation_id)
  expect(io.produce).toHaveBeenCalledOnce()
  expect(io.db.tables.ediel_messages).toHaveLength(1)
  expect(io.db.tables.ediel_dedupe_keys).toHaveLength(1)
})

it.each(['link','website','uncertain','other_company','held','missing_receipt','earlier','claimed_elsewhere','production_off','turned_off'])(
  'signering väcker bara rätt jobb och skickar högst ett Z03 vid dubbelklick och omkörning, %s', async mode => {
    const link = mode !== 'website'
    const receipt = { company_id:companyId, customer_id:customerId, contract_id:contractId,
      ...(link ? {request_id:id(23)} : {application_id:id(24)}) }
    io.db.tables.customer_sites[0].address_hash = 'local-address'
    io.db.tables.customer_operation_jobs = [{
      ...job, company_id: mode === 'other_company' ? id(25) : companyId,
      status: 'queued', attempts: 0, idempotency_key:'contract-signed:' + contractId,
      payload:{trigger:'contract_signed',contract_id:contractId,...(link?{signature_request_id:id(23)}:{})},
      request_snapshot:{address_hash:'local-address'},
    }]
    io.produce.mockImplementationOnce(async () => {
      committedOriginal()
      if (mode === 'missing_receipt') io.db.tables.ediel_outbox = []
      return io.db.tables.ediel_messages[0]
    })
    io.claim.mockResolvedValue(mode === 'earlier' ? null : {id:id(19), company_id:companyId, ediel_message_id:id(14),
      status:'sending', locked_by:mode === 'claimed_elsewhere' ? 'cron' : 'signed-z03-'+job.id, current_send_attempt_id:id(27)})
    io.send.mockResolvedValue({status:mode === 'uncertain' ? 'delivery_uncertain' : 'sent',messageId:id(14)})
    if (mode === 'production_off') Object.assign(io.db.tables.companies[0], {
      operating_environment:'production', ediel_production_status:'live', live_approved_at:'2026-01-03T00:00:00Z',
      ediel_production_enabled:true, live_ediel_enabled:true,
    })
    if (mode === 'turned_off') io.basis.mockRejectedValueOnce(new Error('z03_automation_paused'))
    if (mode === 'held') io.basis.mockRejectedValueOnce(new Error(heldBasisMessage('customer_masterdata_source_held',
      ['source_qualified_customer_identity_registered_address_at_requested_time'])))
    if (mode === 'other_company') {
      await expect(dispatchSignedSwitch(receipt)).rejects.toThrow('signed_switch_claim_mismatch')
    } else {
      await Promise.all([dispatchSignedSwitch(receipt),dispatchSignedSwitch(receipt)])
    }
    await dispatchSignedSwitch(receipt)
    expect(io.rpc.mock.calls.some(([name])=>['gridex_claim_customer_operation_jobs','gridex_terminalize_exhausted_customer_operation_jobs'].includes(name))).toBe(false)
    if (mode === 'production_off' || mode === 'turned_off') {
      if (mode === 'production_off') expect(io.rpc).toHaveBeenCalledWith('gridex_z03_automation_contract_v1',
        {p_company_id:companyId,p_contract_id:contractId})
      expect(io.db.tables.customer_operation_jobs[0]).toMatchObject({
        status:'skipped',result:{reason_code:'z03_automation_paused'},
      })
      expect(io.produce).not.toHaveBeenCalled()
      expect(io.send).not.toHaveBeenCalled()
      return
    }
    if (mode === 'other_company' || mode === 'held') {
      expect(io.produce).not.toHaveBeenCalled()
      expect(io.send).not.toHaveBeenCalled()
      return
    }
    expect(io.db.tables.customer_operation_jobs[0].status).toBe('completed')
    expect(io.produce).toHaveBeenCalledOnce()
    if (['missing_receipt','earlier','claimed_elsewhere'].includes(mode)) expect(io.send).not.toHaveBeenCalled()
    else {
      expect(io.send).toHaveBeenCalledOnce()
      expect(io.claim).toHaveBeenCalledWith({actorUserId,outboxItemId:id(19),workerId:'signed-z03-'+job.id,
        signedJob:{companyId,id:job.id,lockToken:job.lock_token}})
      expect(io.send).toHaveBeenCalledWith({actorUserId,outboxItemId:id(19),workerId:'signed-z03-'+job.id,
        alreadyClaimed:true,sendAttemptId:id(27)})
    }
  })

const meteringOnly = { gridOwnerId: id(12), edielId: '87245', verificationStatus: 'needs_route', registryMeteringOnly: true,
  canUseForUtilts: true, canUseForProdat: false, prodatRouteCount: 0, canStartSupplierSwitch: false, verifiedForCustomerFlow: false }
it.each(['44300', '44600', '52300', '64920', '16405', '87245'])('förbereder enbart mejl för vanligt byte hos %s', async edielId => {
  const mail = await import('@/lib/customer-operations/requestMissingFacilityInformationCore')
  const queue = vi.spyOn(mail, 'requestMissingFacilityInformation').mockResolvedValue({
    status: 'blocked_missing_grid_owner_contact', channel: 'manual_email', requestId: id(111), caseReference: null,
    emailOutboxId: null, poaId: powerId, nextAction: { code: 'grid_owner_contact_required', message: '' }, blockers: [],
  })
  try {
    io.owner.mockResolvedValue({ ...meteringOnly, edielId })
    const facilityId = '735999' + '0'.repeat(11) + '6'
    Object.assign(io.db.tables.customer_sites[0], { facility_id: facilityId, address_hash: 'test', resolution_status: 'facility_verified' })
    io.db.tables.metering_points[0].meter_point_id = facilityId
    expect(await processSupplierSwitch(job)).toMatchObject({ status: 'needs_review', result: {
      grid_owner_information_request_id: id(111), blocker_reason: expect.stringContaining('kontaktadress saknas'),
    } })
    expect(queue).toHaveBeenCalledWith(expect.objectContaining({ companyId, customerId, siteId,
      switchDraft: expect.objectContaining({ contractId, pointId, facilityId, start: request().requested_start_date, poaId: powerId }),
    }))
    io.db.tables.powers_of_attorney[0].contract_id = id(112)
    expect(await processSupplierSwitch(job)).toMatchObject({ status: 'needs_review' })
    expect(queue).toHaveBeenCalledTimes(1)
    expect(io.produce).not.toHaveBeenCalled()
    expect(io.send).not.toHaveBeenCalled()
  } finally { queue.mockRestore() }
})

it('använder elektroniskt byte när en tidigare manuell nätägare har öppnat för byten', async () => {
  io.owner.mockResolvedValue({ ...meteringOnly, edielId: '44300', canUseForProdat: true, prodatRouteCount: 1,
    verificationStatus: 'verified', canStartSupplierSwitch: true })
  expect(await processSupplierSwitch(job)).toMatchObject({ status: 'completed' })
  expect(io.produce).toHaveBeenCalledExactlyOnceWith({ actorUserId, switchRequestId })
  expect(io.db.tables.manual_email_outbox ?? []).toHaveLength(0)
})

it.each([
  { prodatRouteCount: 1 }, { canUseForUtilts: false }, { canUseForProdat: true },
  { verificationStatus: 'unresolved_duplicate' }, { switchHold: 'company_test' }, { gridOwnerId: id(119) },
])('gör inte om spärrat eller osäkert byte till mejl vid %j', async change => {
  io.owner.mockResolvedValue({ ...meteringOnly, edielId: '44300', ...change })
  expect(await processSupplierSwitch(job)).toMatchObject({ status: 'needs_review', result: {
    blockers: expect.arrayContaining(['verifierad nätägare']),
  } })
  expect(io.produce).not.toHaveBeenCalled()
  expect(io.db.tables.manual_email_outbox ?? []).toHaveLength(0)
})

it('läser registret igen vid köning och före överlämning av mejl', async () => {
  const { switchMailDraft } = await import('@/lib/customer-operations/manualSwitchDraft')
  const facilityId = '735999' + '0'.repeat(11) + '6'
  Object.assign(io.db.tables.customer_sites[0], { facility_id: facilityId, address_hash: 'test', resolution_status: 'facility_verified' })
  io.db.tables.metering_points[0].meter_point_id = facilityId
  const scope = { companyId, customerId, siteId, pointId, contractId, gridOwnerId: id(12) }
  io.owner.mockResolvedValueOnce(meteringOnly).mockResolvedValue({ ...meteringOnly, prodatRouteCount: 1 })
  const draft = await switchMailDraft(scope)
  expect(draft).toMatchObject(scope)
  expect(await switchMailDraft(scope)).toBeNull()
  expect(io.owner).toHaveBeenLastCalledWith(id(12), companyId, { normalSwitch: true, environment: 'company' })
})
