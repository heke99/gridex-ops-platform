// Samlad åtgärdsplan 2026-12-19, avsnitt 13 delspår 7: the facility response
// passes the information request's own contract to the intake, so a site with
// two contracts is no false review stop. Fixture shared with
// manual-mail-continuation.test.ts; synthetic ids, two tenants.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const input = { companyId: 'tenant-a', customerId: 'customer-a', siteId: 'site-a', requestId: 'request-a', inboundId: 'mail-a' }
const sourceHash = 'a'.repeat(64)
const receivedAt = '2027-01-31T12:00:00.000Z'
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb, rpc: vi.fn(), reconcile: vi.fn(), ensureSupplier: vi.fn(),
  intake: vi.fn(), next: vi.fn(), facilityEvent: vi.fn(), event: vi.fn(), workflow: vi.fn(), followUp: vi.fn(),
  commits: 0, completeCommercial: true, pointId: 'meter-a' as string | null }))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => io.db.client.from(table), rpc: io.rpc } }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/customer-operations/supplierSwitchOrchestration', () => ({ reconcileSupplierSwitchAfterCustomerDataChange: io.reconcile }))
vi.mock('@/lib/customer-operations/ensureManualSupplierInformation', () => ({ ensureManualSupplierInformationForSite: io.ensureSupplier }))
vi.mock('@/lib/customer-operations/customerIntakeOrchestrator', () => ({ evaluateCustomerIntake: io.intake }))
vi.mock('@/lib/customer-operations/customerProcessNextStepEngine', () => ({ evaluateAndRunNextCustomerStep: io.next }))
vi.mock('@/lib/customer-operations/customerProcessEvents', () => ({ emitCustomerProcessEvent: io.event, emitFacilityLookupCompletedEvent: io.facilityEvent }))
vi.mock('@/lib/website/customerApplicationWorkflowBridge', () => ({ transitionCorrelatedCustomerApplicationWorkflow: io.workflow }))
vi.mock('@/lib/customer-operations/manualGridOwnerFollowUps', () => ({ followUpDueAt: io.followUp }))

import { completeFacilityLookupAndRunNextSteps } from '@/lib/customer-operations/facilityResponseOrchestrator'

const row = (value: unknown): Row => value as Row
function canonicalResult(): Row {
  return { ok: true, requestId: 'request-a', customerId: 'customer-a', customerSiteId: 'site-a',
    meteringPointRecordId: io.pointId, operationId: 'operation-a', facilityId: '735999100000000001',
    meteringPointExternalId: io.pointId ? '735999100000000002' : null, gridAreaCode: 'LKR', priceAreaCode: 'SE4' }
}
function application(kind: 'commercial' | 'facility'): Row {
  return { version: 1, ...input, inbound_id: input.inboundId, sourceHash, receivedAt, applied: true,
    ...(kind === 'commercial' ? { complete: io.completeCommercial, terms: { earliestStartDate: '2027-04-01', effectiveStartDate: '2027-04-01' } }
      : { result: canonicalResult() }) }
}
function seed(kind: 'commercial' | 'facility' = 'commercial', applied = true): void {
  const committed = application(kind)
  io.db = createFakeDb({
    grid_owner_information_requests: [{ id: 'request-a', company_id: 'tenant-a', customer_id: 'customer-a', customer_site_id: 'site-a',
      created_by: 'request-author', request_type: kind === 'commercial' ? 'current_supplier_contract_information_request' : 'facility_identifier_lookup',
      status: applied ? 'completed' : 'waiting_manual_response', metadata: {}, parsed_payload: applied ? committed : {}, grid_owner_id: 'owner-a',
      facility_id: '735999100000000001', metering_point_id: io.pointId ? '735999100000000002' : null, grid_area_code: 'LKR', price_area: 'SE4',
      operation_id: 'operation-a', sent_at: '2026-09-01T10:00:00Z' }],
    manual_inbound_messages: [{ id: 'mail-a', company_id: 'tenant-a', customer_id: 'customer-a', customer_site_id: 'site-a', request_id: 'request-a',
      processing_state: applied ? 'applied' : 'matched', resolution_status: 'matched', received_at: receivedAt,
      extracted_payload: { sender_credible: true, sender_verification: { status: 'verified' }, ai_read_only: { status: 'completed', paid_attempt: 'original' },
        manual_automation: { version: 1, sourceHash, ...(applied ? { application: committed } : {}) } } }],
  })
}
function sourcePayload(): Row { return row(io.db.tables.manual_inbound_messages[0].extracted_payload) }
function request(): Row { return io.db.tables.grid_owner_information_requests[0] }
function facilityInput() {
  return { companyId: 'tenant-a', requestId: 'request-a', actorUserId: null, source: 'system' as const,
    facilityId: '735999100000000001', meteringPointId: io.pointId ? '735999100000000002' : null, gridAreaCode: 'LKR', priceAreaCode: 'SE4',
    automaticInbound: { inboundId: 'mail-a', sourceHash, facts: {} } }
}

beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date(receivedAt))
  io.commits = 0; io.completeCommercial = true; io.pointId = 'meter-a'; seed()
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Continuation must not infer again') }))
  io.reconcile.mockResolvedValue({ ok: true, supplierSwitchRequestId: 'switch-a' })
  io.ensureSupplier.mockResolvedValue({ status: 'ready' })
  io.intake.mockResolvedValue({ nextAction: 'start_supplier_switch', state: 'ready_for_supplier_switch' })
  io.next.mockResolvedValue({ decision: 'prepare_supplier_switch', actionTaken: 'switch_queued', blockers: [], supplierSwitchRequestId: 'switch-a' })
  io.facilityEvent.mockResolvedValue(undefined); io.event.mockResolvedValue(undefined); io.workflow.mockResolvedValue(undefined)
  io.followUp.mockResolvedValue(new Date('2027-02-05T07:00:00.000Z'))
  io.rpc.mockImplementation(async (name: string, args: Row) => {
    const kind = name === 'gridex_apply_manual_commercial_reply_v1' ? 'commercial' : name === 'gridex_apply_manual_facility_reply_v1' ? 'facility' : null
    if (!kind) throw new Error(`Undeclared continuation RPC: ${name}`)
    if (args.p_company_id !== 'tenant-a' || args.p_request_id !== 'request-a' || args.p_inbound_id !== 'mail-a') throw new Error('Wrong RPC scope')
    const automation = row(sourcePayload().manual_automation)
    const prior = row(automation.application ?? {})
    if (prior.applied === true) return { data: { ...(kind === 'facility' ? row(prior.result) : {}), ok: true, applied: true, complete: prior.complete,
      alreadyApplied: true, customerId: 'customer-a', customerSiteId: 'site-a' }, error: null }
    const committed = application(kind)
    request().status = kind === 'commercial' && !io.completeCommercial ? 'manual_response_received' : 'completed'
    request().parsed_payload = committed
    io.db.tables.manual_inbound_messages[0].processing_state = 'applied'
    io.db.tables.manual_inbound_messages[0].extracted_payload = { ...sourcePayload(), manual_automation: { ...automation, application: committed } }
    io.commits++
    return { data: { ...(kind === 'facility' ? row(committed.result) : {}), ok: true, applied: true, complete: kind === 'commercial' ? io.completeCommercial : undefined,
      customerId: 'customer-a', customerSiteId: 'site-a' }, error: null }
  })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('the facility response is evaluated for the request\'s contract', () => {
  const CONTRACT = '00000000-0000-4000-8000-0000000007a9'

  it('passes the information request\'s contract to the intake', async () => {
    seed('facility', false)
    request().customer_contract_id = CONTRACT
    await completeFacilityLookupAndRunNextSteps(facilityInput())
    expect(io.intake).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      companyId: 'tenant-a', customerId: 'customer-a', siteId: 'site-a', contractId: CONTRACT,
    }))
  })

  it('passes no contract when the request has none (unchanged behaviour)', async () => {
    seed('facility', false)
    await completeFacilityLookupAndRunNextSteps(facilityInput())
    expect(io.intake).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ contractId: null }))
  })

  it('never takes the contract from a request of another tenant', async () => {
    seed('facility', false)
    io.db.tables.grid_owner_information_requests.push({ ...request(), company_id: 'tenant-b', customer_contract_id: CONTRACT })
    await completeFacilityLookupAndRunNextSteps(facilityInput())
    expect(io.intake).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ contractId: null }))
  })
})
