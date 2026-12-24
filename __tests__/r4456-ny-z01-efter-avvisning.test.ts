// r4456: F02, PV.02, PV.03, NY.02
// En avvisad Z01 sänds aldrig om av automatiken. En handläggare begär den nya, och den får
// ett eget ärende och egna referenser. Den verkliga koden för automation, begäran och
// slutförande körs. Databasen, nätägarsökningen och själva sändningen är ersatta. Påhittad data.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Row } from './helpers/r4456MemoryDb'

const db = vi.hoisted(() => ({ rows: {} as Record<string, Row[]> }))
const port = vi.hoisted(() => ({ createGodr: vi.fn(), prepare: vi.fn() }))
vi.mock('@/lib/supabase/service', async () => {
  const { memoryTable } = await import('./helpers/r4456MemoryDb')
  return { supabaseService: {
    auth: { getUser: async () => ({ data: { user: null } }) },
    from: memoryTable(db),
    rpc: async (name: string, input: { p_request: Row; p_company_id: string }) => {
      if (name !== 'gridex_create_customer_info_request_v1') throw Error(`Okänt anrop ${name}`)
      // customer_info_requests_company_automation_key_uidx: samma nyckel ger det ärende som redan finns.
      const existing = input.p_request.automation_key && db.rows.customer_info_requests.find(row => row.company_id === input.p_company_id && row.automation_key === input.p_request.automation_key)
      if (existing) return { data: { created: false, request: structuredClone(existing) }, error: null }
      const request = { verified_payload: {}, requested_data_categories: [], blocker_reason: null, grid_owner_data_request_id: null, outbound_request_id: null, ediel_message_id: null, sent_at: null,
        status: 'draft', ...structuredClone(input.p_request), company_id: input.p_company_id, id: id(100 + db.rows.customer_info_requests.length), created_at: new Date().toISOString(), updated_at: new Date().toISOString() }
      db.rows.customer_info_requests.push(request)
      return { data: { created: true, request: structuredClone(request) }, error: null }
    },
  } }
})
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/cis/db-data', () => ({ createGridOwnerDataRequest: port.createGodr }))
vi.mock('@/lib/ediel/flows/prodatCustomerMasterdata', () => ({ prepareAndQueueProdatZ01FromDataRequest: port.prepare }))
vi.mock('@/lib/ediel/customerInfoEnvironmentResolver', () => ({ resolveCustomerInfoOperationEnvironment: async () => ({ status: 'resolved', environment: 'test', evidence: {} }) }))
vi.mock('@/lib/customer-operations/customerIntakeOrchestrator', () => ({ evaluateSiteFacilityIdentity: async () => ({ siteExists: true, facilityReady: true }), resumeCustomerIntake: vi.fn() }))
vi.mock('@/lib/ediel/permissions/permissionMarketTransition', () => ({ applyPermissionMarketSource: vi.fn() }))
vi.mock('@/lib/ediel/services/manualPermission', () => ({ prepareManualServicePermission: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: ACTOR }) }))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCustomerSiteTenant: async () => undefined, assertMeteringPointTenant: async () => undefined }))
vi.mock('@/app/admin/customers/[id]/actions.part-4', () => ({ requireCustomerMutationContext: async () => ({ companyId: OWN }) }))
vi.mock('@/lib/customer-operations/customerProcessEvents', () => ({ emitCustomerProcessEvent: async () => null }))
vi.mock('@/lib/customer-operations/customerProcessRouteReadiness', () => ({ evaluateCustomerProcessRouteReadiness: async () => ({ ready: true, blockers: [] }) }))
vi.mock('@/lib/customer-operations/switchReadiness', () => ({ persistSwitchReadinessSnapshot: async () => undefined,
  checkSupplierSwitchReadiness: async () => ({ ready: false, blockers: [{ code: 'not_ready', message: 'Inte klart.' }], readinessSnapshot: {}, siteReadiness: { siteId: SITE, customerId: CUSTOMER, issues: [] } }) }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: async () => null }))
vi.mock('@/lib/customer-operations/automation.part-1', async original => ({
  ...await original<typeof import('@/lib/customer-operations/automation.part-1')>(),
  resolveCustomerSiteGridOwner: async () => ({ state: 'verified', result: { gridOwnerId: GRID } }),
}))

import { startAutomaticOnboardingAction } from '@/app/admin/customers/[id]/actions.part-2'
import { evaluateAndRunNextCustomerStep } from '@/lib/customer-operations/customerProcessNextStepEngine'
import { enqueueCustomerDataRequestAutomation, type JobRow } from '@/lib/customer-operations/automation.part-1'
import { processCustomerDataRequest } from '@/lib/customer-operations/automation.part-2'
import { finalizeStuckZ01GridOwnerDataRequest } from '@/lib/customer-operations/z01Finalizer'
import { deriveEdielProcessNextAction } from '@/lib/ediel/operations/processNextAction'
import { allocateZ01WireReferences } from '@/lib/ediel/prodat/z01WireReferences'
import { queueCustomerInfoRequestForDispatch } from '@/lib/onboarding/infoRequests'
import { newInfoRequestHref } from '@/lib/onboarding/newInfoRequestHref'
import { findLatestRejectedZ01Request } from '@/lib/onboarding/rejectedZ01'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const OWN = id(1), OTHER = id(2), CUSTOMER = id(3), SITE = id(4), POINT = id(5), DOCUMENT = id(6), POA = id(7), GRID = id(8), ACTOR = id(9), REJECTED = id(10), OLD_GODR = id(11), OPERATION = id(12)
const now = '2026-10-06T15:00:00.000Z'
const rejected = (extra: Row = {}): Row => ({ id: REJECTED, company_id: OWN, customer_id: CUSTOMER, site_id: SITE, metering_point_id: POINT, grid_owner_id: GRID,
  authorization_document_id: DOCUMENT, request_type: 'z01_customer_masterdata', target_party_type: 'grid_owner', status: 'negative_aperak', blocker_code: 'negative_aperak',
  blocker_reason: 'Nätföretaget avvisade begäran med negativt APERAK (felkod 40, fält 107).', requested_data_categories: ['customer_masterdata'], verified_payload: {},
  grid_owner_data_request_id: OLD_GODR, outbound_request_id: id(13), ediel_message_id: id(14), operation_id: OPERATION, created_at: '2026-10-05T10:00:00.000Z', updated_at: '2026-10-06T10:00:00.000Z', ...extra })
const job = (payload: Row = {}) => ({ id: id(40), company_id: OWN, customer_id: CUSTOMER, customer_site_id: SITE, metering_point_id: POINT, created_by: ACTOR, operation_id: id(41), payload }) as unknown as JobRow
const requests = () => db.rows.customer_info_requests
const nextStep = () => evaluateAndRunNextCustomerStep({ companyId: OWN, customerId: CUSTOMER, siteId: SITE, trigger: 'facility_data_received', source: 'system', actorUserId: ACTOR })
const nothingSent = () => { expect(port.createGodr).not.toHaveBeenCalled(); expect(port.prepare).not.toHaveBeenCalled() }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(now)); vi.clearAllMocks()
  db.rows = {
    customers: [{ id: CUSTOMER, company_id: OWN }],
    customer_sites: [{ id: SITE, company_id: OWN, customer_id: CUSTOMER, grid_owner_id: GRID, facility_id: '735999000000000001' }],
    metering_points: [{ id: POINT, company_id: OWN, customer_id: CUSTOMER, site_id: SITE, grid_owner_id: GRID }],
    customer_info_requests: [rejected()],
    grid_owner_data_requests: [{ id: OLD_GODR, company_id: OWN, customer_id: CUSTOMER, request_scope: 'customer_masterdata', status: 'sent', operation_id: OPERATION, request_payload: {}, response_payload: {} }],
    customer_authorization_documents: [{ id: DOCUMENT, company_id: OWN, customer_id: CUSTOMER, site_id: SITE, metering_point_id: POINT, power_of_attorney_id: POA, customer_contract_id: null,
      document_type: 'power_of_attorney', status: 'active', file_path: 'SYNTHETIC_ONLY/poa.pdf', metadata: {}, created_at: now }],
    powers_of_attorney: [{ id: POA, company_id: OWN, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE, metering_point_id: POINT, document_id: DOCUMENT, status: 'signed', signed_at: now, revoked_at: null,
      valid_from: '2026-10-01', valid_to: '2026-12-31', valid_until: '2026-12-31', scope: 'grid_owner_data', signed_scope_snapshot: ['grid_owner_data'], scope_summary: { scopes: ['grid_owner_data'] }, fullmakt_snapshot: {}, customer_contract_id: null }],
    authorization_scopes: [{ id: id(15), company_id: OWN, customer_id: CUSTOMER, authorization_document_id: DOCUMENT, scope_type: 'customer_onboarding', status: 'active', covers_grid_owner_data: true,
      covers_current_supplier_contract: false, covers_metering_data: false, valid_from: '2026-10-01', valid_to: '2026-12-31', revoked_at: null, signed_scope_snapshot: ['grid_owner_data'], evidence_note: null, created_at: now }],
  }
  port.createGodr.mockImplementation(async (input: Row) => {
    const created = { id: id(200 + port.createGodr.mock.calls.length), company_id: OWN, customer_id: input.customerId, site_id: input.siteId, metering_point_id: input.meteringPointId,
      authorization_document_id: input.authorizationDocumentId, operation_id: input.operationId, request_payload: structuredClone(input.requestPayload), external_reference: input.externalReference, status: 'pending' }
    db.rows.grid_owner_data_requests.push(created)
    return structuredClone(created)
  })
  port.prepare.mockImplementation(async (input: Row) => ({ prepared: true, dataRequest: { id: input.gridOwnerDataRequestId }, outbound: { id: id(300), ediel_route_profile_id: null, communication_route_id: null },
    message: { id: id(301), interchange_reference: 'S', transaction_reference: 'S', correlation_reference: 'S', external_reference: 'S' }, blockerReason: null, blockerCode: null, blockerDetails: null }))
})
afterEach(() => vi.useRealTimers())

describe('automatiken sänder aldrig en ny Z01 efter en avvisning', () => {
  it('stoppas: ett automatiskt steg lämnar kunden till granskning och skapar inget', async () => {
    const before = structuredClone(requests())
    expect(await processCustomerDataRequest(job())).toMatchObject({ status: 'needs_review', result: { reason: 'negative_aperak', customer_info_request_id: REJECTED,
      next_required_action: 'Kontakta kunden, rätta uppgifterna och sänd en ny Z01.' } })
    expect(requests()).toEqual(before); nothingSent()
  })
  it('stoppas: också när handläggaren har stängt det avvisade ärendet', async () => {
    requests()[0] = rejected({ status: 'cancelled', verified_payload: { manual_closure: { previous_status: 'negative_aperak' } } })
    expect(await processCustomerDataRequest(job())).toMatchObject({ status: 'needs_review' })
    expect(requests()).toHaveLength(1); nothingSent()
  })
  it('stoppas: en tidigare rättning räcker inte när även den nya har avvisats', async () => {
    requests().push(rejected({ id: id(20), created_at: '2026-10-06T12:00:00.000Z' }))
    expect(await processCustomerDataRequest(job({ corrected_request_id: REJECTED }))).toMatchObject({ status: 'needs_review', result: { customer_info_request_id: id(20) } })
    nothingSent()
  })
  it('stoppas: samma ärende förbereds aldrig en gång till', async () => {
    const before = structuredClone(db.rows)
    expect(await queueCustomerInfoRequestForDispatch({ companyId: OWN, actorUserId: ACTOR, requestId: REJECTED })).toMatchObject({ status: 'negative_aperak', blockerCode: 'negative_aperak' })
    expect(db.rows).toEqual(before); nothingSent()
  })
  it('stoppas: slutförandet av en fastnad begäran rör inte den avvisade', async () => {
    const before = structuredClone(requests())
    await expect(finalizeStuckZ01GridOwnerDataRequest({ companyId: OWN, actorUserId: ACTOR, gridOwnerDataRequestId: OLD_GODR, customerInfoRequestId: REJECTED, dryRun: false }))
      .rejects.toThrow('avvisade Z01')
    expect(requests()).toEqual(before); nothingSent()
  })
  it('ett sparat jobb bär handläggarens begäran bara när en handläggare bad om den', async () => {
    const input = { companyId: OWN, customerId: CUSTOMER, siteId: SITE, meteringPointId: POINT, actorUserId: ACTOR }
    await enqueueCustomerDataRequestAutomation(input)
    await enqueueCustomerDataRequestAutomation({ ...input, requestedByHandler: true })
    const [automatic, asked] = db.rows.customer_operation_jobs.map(row => row.payload as Row)
    expect(automatic).not.toHaveProperty('corrected_request_id')
    expect(asked.corrected_request_id).toBe(REJECTED)
    nothingSent()
  })
  // Ett senare ärende som ingen har fått: utkastet avbröts, kundärendet stoppade det, eller det ligger kvar.
  it.each([
    ['utkast', { status: 'draft' }], ['avbrutet utkast', { status: 'cancelled' }], ['förberett och avbrutet', { status: 'cancelled', ediel_message_id: id(24) }],
    ['stoppat före sändning', { status: 'failed', ediel_message_id: id(24) }], ['väntar på fullmakt', { status: 'missing_authorization' }],
  ])('stoppas: ett nyare ärende som aldrig sändes döljer inte avvisningen (%s)', async (_fall, newer) => {
    requests().push(rejected({ id: id(22), blocker_code: null, ediel_message_id: null, grid_owner_data_request_id: null, sent_at: null, created_at: '2026-10-06T12:00:00.000Z', ...newer }))
    expect(await processCustomerDataRequest(job())).toMatchObject({ status: 'needs_review', result: { customer_info_request_id: REJECTED } })
    expect(await nextStep()).toMatchObject({ decision: 'manual_review', blockers: [{ code: 'negative_aperak' }] })
    expect(requests()).toHaveLength(2); nothingSent()
  })
  it('stoppas: många avbrutna utkast döljer inte avvisningen', async () => {
    for (let n = 0; n < 30; n += 1) requests().push(rejected({ id: id(500 + n), status: 'cancelled', blocker_code: null, ediel_message_id: null, sent_at: null, created_at: `2026-10-06T12:00:${n + 10}.000Z` }))
    expect(await processCustomerDataRequest(job())).toMatchObject({ status: 'needs_review' }); nothingSent()
  })
  it('stoppas: ett kundärende har stoppat den avvisade begäran', async () => {
    requests()[0] = rejected({ status: 'cancelled', blocker_reason: 'Stoppat av kundärende.' })
    expect(await processCustomerDataRequest(job())).toMatchObject({ status: 'needs_review' }); nothingSent()
  })
  it.each(['cancelled', 'manual_review_required'])('stoppas: händelsen räcker när ärendet har skrivits över till %s', async status => {
    requests()[0] = rejected({ status, blocker_code: 'z02_processing_enqueue_failed' })
    db.rows.customer_info_request_events = [{ company_id: OWN, customer_id: CUSTOMER, customer_info_request_id: REJECTED, event_type: 'z01_negative_aperak' }]
    expect(await processCustomerDataRequest(job())).toMatchObject({ status: 'needs_review', result: { customer_info_request_id: REJECTED } }); nothingSent()
    db.rows.customer_info_request_events[0].company_id = OTHER
    expect(await findLatestRejectedZ01Request({ companyId: OWN, customerId: CUSTOMER, siteId: SITE })).toBeNull()
  })
  it('stoppas: kundprocessens nästa steg förbereder inte den avvisade, och ett stängt ärende går vidare utan ny Z01', async () => {
    const before = structuredClone(requests())
    expect(await nextStep()).toMatchObject({ decision: 'manual_review', blockers: [{ code: 'negative_aperak' }] })
    expect(requests()).toEqual(before)
    requests()[0] = rejected({ status: 'cancelled' })
    expect(await nextStep()).toMatchObject({ decision: 'wait_for_ack', actionTaken: null })
    expect(requests()).toHaveLength(1); nothingSent()
  })
})

describe('handläggarens nya Z01', () => {
  it('försvinner inte när anläggningen sparades strax innan, och två klick ger en begäran', async () => {
    await enqueueCustomerDataRequestAutomation({ companyId: OWN, customerId: CUSTOMER, siteId: SITE, meteringPointId: POINT, actorUserId: ACTOR, source: 'site_saved' })
    const form = new FormData()
    for (const [key, value] of [['customer_id', CUSTOMER], ['site_id', SITE], ['metering_point_id', POINT]]) form.set(key, value)
    expect(await startAutomaticOnboardingAction({} as never, form)).toMatchObject({ ok: true, status: 'started' })
    await startAutomaticOnboardingAction({} as never, form)
    const jobs = db.rows.customer_operation_jobs
    expect(jobs.map(row => (row.payload as Row).corrected_request_id)).toEqual([undefined, REJECTED])
    // Det automatiska jobbet körs först och sänder inget. Handläggarens jobb ger en ny Z01.
    expect(await processCustomerDataRequest(jobs[0] as unknown as JobRow)).toMatchObject({ status: 'needs_review' }); nothingSent()
    expect(await processCustomerDataRequest(jobs[1] as unknown as JobRow)).toMatchObject({ result: { reason: 'z01_prepared_pending_send_guard' } })
    expect(port.prepare).toHaveBeenCalledTimes(1); expect(requests()).toHaveLength(2)
  })
  it('som är förberedd eller sänd ersätter avvisningen, så nästa steg blockeras inte', async () => {
    for (const newer of [{ status: 'z01_prepared', sent_at: null }, { status: 'waiting_for_z02', sent_at: now }]) {
      requests().splice(1, 1, rejected({ id: id(23), blocker_code: null, ediel_message_id: id(24), created_at: '2026-10-06T12:00:00.000Z', ...newer }))
      expect(await findLatestRejectedZ01Request({ companyId: OWN, customerId: CUSTOMER, siteId: SITE, meteringPointId: POINT })).toBeNull()
    }
  })
  it.each(['cancelled', 'failed', 'rejected'])('som är sänd och sedan %s ersätter fortfarande avvisningen', async status => {
    requests().push(rejected({ id: id(23), blocker_code: null, ediel_message_id: id(24), created_at: '2026-10-06T12:00:00.000Z', sent_at: now, status }))
    expect(await findLatestRejectedZ01Request({ companyId: OWN, customerId: CUSTOMER, siteId: SITE, meteringPointId: POINT })).toBeNull()
    requests()[1].sent_at = null
    expect(await findLatestRejectedZ01Request({ companyId: OWN, customerId: CUSTOMER, siteId: SITE, meteringPointId: POINT })).toMatchObject({ id: REJECTED })
  })
  it('blir ett nytt ärende med nytt meddelande-id, och det avvisade ärendet är oförändrat', async () => {
    const old = structuredClone(requests()[0])
    expect(await processCustomerDataRequest(job({ corrected_request_id: REJECTED }))).toMatchObject({ result: { reason: 'z01_prepared_pending_send_guard' } })
    expect(requests()).toHaveLength(2); expect(requests()[0]).toEqual(old)
    expect(requests()[1].id).not.toBe(REJECTED)
    expect(port.createGodr).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ automationKey: `customer-info-request:${requests()[1].id}:z01` }))
    expect(port.prepare).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ gridOwnerDataRequestId: requests()[1].grid_owner_data_request_id }))
    expect(requests()[1].grid_owner_data_request_id).not.toBe(OLD_GODR)
  })
  it('varje begäran får egna referenser i meddelandet', () => {
    const [first, second] = [allocateZ01WireReferences({ documentReference: 'Z01-A' }), allocateZ01WireReferences({ documentReference: 'Z01-B' })]
    expect(second.documentReference).not.toBe(first.documentReference)
    expect(second.interchangeReference).not.toBe(first.interchangeReference)
    expect(second.transactionReference).not.toBe(first.transactionReference)
  })
  it('länken till en ny begäran väljer samma kund, anläggning och mätpunkt', () => {
    expect(newInfoRequestHref({ customer_id: CUSTOMER, site_id: SITE, metering_point_id: POINT }))
      .toBe(`/admin/customer-info-requests?customer_id=${CUSTOMER}&site_id=${SITE}&metering_point_id=${POINT}#create-info-request`)
    expect(newInfoRequestHref({ customer_id: CUSTOMER, site_id: null, metering_point_id: POINT })).toBe(`/admin/customer-info-requests?customer_id=${CUSTOMER}#create-info-request`)
  })
})

describe('en öppen Z01 per anläggning', () => {
  const OP_A = id(41), OP_B = id(42), POINT_2 = id(51)
  const run = (point: string | null, operation = OP_A, payload: Row = {}) => processCustomerDataRequest({ ...job(payload), id: operation, operation_id: operation, metering_point_id: point } as JobRow)
  const prepared = () => requests().filter(row => row.status === 'z01_prepared')
  const PREPARED = { result: { reason: 'z01_prepared_pending_send_guard' } }
  /** Fullmakten gäller hela anläggningen, så ett jobb utan mätpunkt är också behörigt. */
  beforeEach(() => {
    db.rows.customer_info_requests = []
    db.rows.metering_points.push({ id: POINT_2, company_id: OWN, customer_id: CUSTOMER, site_id: SITE, grid_owner_id: GRID })
    db.rows.customer_authorization_documents[0].metering_point_id = null
    db.rows.powers_of_attorney[0].metering_point_id = null
  })
  it.each([
    ['handläggaren med mätpunkt, automatiken utan', POINT, null], ['handläggaren utan mätpunkt, automatiken med', null, POINT],
    ['båda med samma mätpunkt', POINT, POINT], ['båda utan mätpunkt', null, null],
  ])('stoppas: det andra jobbet förbereder ingen till (%s)', async (_fall, handler, automatic) => {
    requests().push(rejected())
    expect(await run(handler, OP_A, { corrected_request_id: REJECTED })).toMatchObject(PREPARED)
    const before = structuredClone(requests())
    expect(await run(automatic, OP_B)).toMatchObject({ status: 'skipped', result: { reason: 'z01_already_open', customer_info_request_id: before[1].id } })
    expect(requests()).toEqual(before); expect(prepared()).toHaveLength(1)
    expect(port.createGodr).toHaveBeenCalledTimes(1); expect(port.prepare).toHaveBeenCalledTimes(1)
  })
  it.each([[POINT, null], [null, POINT], [POINT, POINT]])('stoppas: automatiken först och handläggaren sedan ger en Z01 (%s, %s)', async (automatic, handler) => {
    expect(await run(automatic)).toMatchObject(PREPARED)
    expect(await run(handler, OP_B)).toMatchObject({ status: 'skipped' })
    expect(prepared()).toHaveLength(1); expect(port.prepare).toHaveBeenCalledTimes(1)
  })
  it.each([[POINT, null], [null, POINT], [null, null], [POINT, POINT]])('två samtidiga jobb ger en Z01 (%s, %s)', async (first, second) => {
    const outcomes = await Promise.all([run(first, OP_A), run(second, OP_B)])
    expect(requests()).toHaveLength(1); expect(port.prepare).toHaveBeenCalledTimes(1)
    expect(outcomes.map(own => own.status).sort()).toEqual(['needs_review', 'queued'])
    // Det väntande jobbet körs igen när det andra är klart, och ser då den öppna Z01.
    const waiting = outcomes.findIndex(own => own.status === 'queued')
    expect(outcomes[waiting].runAfter).toBe('2026-10-06T15:05:00.000Z')
    expect(await run([first, second][waiting], [OP_A, OP_B][waiting])).toMatchObject({ status: 'skipped' })
    expect(requests()).toHaveLength(1); expect(port.prepare).toHaveBeenCalledTimes(1)
  })
  it.each(['sent_to_grid_owner', 'waiting_for_z02', 'manual_review_required'])('stoppas: en sänd Z01 (%s) förbereds inte en gång till och ändras inte', async status => {
    requests().push(rejected({ status, blocker_code: null, sent_at: now, metering_point_id: null, grid_owner_id: id(18) }))
    const before = structuredClone([requests(), db.rows.grid_owner_data_requests])
    expect(await run(POINT)).toMatchObject({ status: 'skipped', result: { customer_info_request_id: REJECTED } })
    expect([requests(), db.rows.grid_owner_data_requests]).toEqual(before); nothingSent()
  })
  it('stoppas: ett jobb utan fullmakt ändrar inte den öppna', async () => {
    requests().push(rejected({ status: 'waiting_for_z02', blocker_code: null, sent_at: now }))
    db.rows.authorization_scopes = []; const before = structuredClone(requests())
    expect(await run(null)).toMatchObject({ status: 'skipped' }); expect(requests()).toEqual(before)
  })
  it('två kända mätpunkter på anläggningen stoppar inte varandra, var för sig eller samtidigt', async () => {
    await run(POINT, OP_A); expect(await run(POINT_2, OP_B)).toMatchObject(PREPARED)
    expect(prepared().map(row => row.metering_point_id)).toEqual([POINT, POINT_2])
    db.rows.customer_info_requests = []
    expect(await Promise.all([run(POINT, OP_A), run(POINT_2, OP_B)])).toMatchObject([PREPARED, PREPARED])
    expect(prepared().map(row => row.metering_point_id).sort()).toEqual([POINT, POINT_2])
  })
  it('ett äldre ärende som aldrig förbereddes återanvänds och får mätpunkten', async () => {
    requests().push(rejected({ status: 'blocked', blocker_code: 'grid_area_not_verified', metering_point_id: null, grid_owner_id: null, ediel_message_id: null, outbound_request_id: null, grid_owner_data_request_id: null, sent_at: null }))
    expect(await run(POINT)).toMatchObject(PREPARED)
    expect(requests()).toEqual([expect.objectContaining({ id: REJECTED, status: 'z01_prepared', metering_point_id: POINT, grid_owner_id: GRID })])
  })
  it('stoppas: en avvisad som skrivits över återanvänds inte av handläggarens nya begäran', async () => {
    requests().push(rejected({ status: 'manual_review_required', blocker_code: 'z02_processing_enqueue_failed' }))
    db.rows.customer_info_request_events = [{ company_id: OWN, customer_id: CUSTOMER, customer_info_request_id: REJECTED, event_type: 'z01_negative_aperak' }]
    expect(await run(POINT, OP_A, { corrected_request_id: REJECTED })).toMatchObject(PREPARED)
    expect(requests()).toHaveLength(2); expect(requests()[0].status).toBe('manual_review_required')
  })
  it('en avslutad Z01 hindrar inte nästa', async () => {
    await run(POINT); Object.assign(requests()[0], { status: 'completed' })
    expect(await run(POINT, OP_B)).toMatchObject(PREPARED); expect(requests()).toHaveLength(2)
  })
  it('ett annat bolags öppna Z01 för samma anläggnings-id stoppar inte', async () => {
    requests().push(rejected({ company_id: OTHER, status: 'z01_prepared', blocker_code: null })); const foreign = structuredClone(requests()[0])
    expect(await run(POINT)).toMatchObject(PREPARED)
    expect(requests()[0]).toEqual(foreign); expect(prepared()).toHaveLength(2)
  })
})

describe('avgränsning', () => {
  it('ett annat bolags avvisning stoppar inte den egna begäran', async () => {
    requests()[0] = rejected({ company_id: OTHER })
    const foreign = structuredClone(requests()[0])
    expect(await findLatestRejectedZ01Request({ companyId: OWN, customerId: CUSTOMER, siteId: SITE, meteringPointId: POINT })).toBeNull()
    await processCustomerDataRequest(job())
    expect(port.prepare).toHaveBeenCalledTimes(1)
    expect(requests()[0]).toEqual(foreign)
  })
  it('en avvisning för en annan mätpunkt på anläggningen stoppar inte', async () => {
    requests()[0] = rejected({ metering_point_id: id(50) })
    expect(await findLatestRejectedZ01Request({ companyId: OWN, customerId: CUSTOMER, siteId: SITE, meteringPointId: POINT })).toBeNull()
  })
  it('ett nyare besvarat ärende betyder att avvisningen är passerad', async () => {
    requests().push(rejected({ id: id(21), status: 'ready_for_switch', blocker_code: null, created_at: '2026-10-06T12:00:00.000Z' }))
    expect(await findLatestRejectedZ01Request({ companyId: OWN, customerId: CUSTOMER, siteId: SITE, meteringPointId: POINT })).toBeNull()
  })
})

describe('nästa steg för handläggaren', () => {
  const message = { id: id(14), company_id: OWN, environment: 'test', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z01', status: 'sent',
    requires_contrl: true, contrl_status: 'received', contrl_due_at: null, requires_aperak: false, aperak_status: 'not_required' }
  const next = (status: string) => deriveEdielProcessNextAction({ companyId: OWN, message, evaluatedAt: now, access: { canRead: true, canReview: true }, expectation: {
    id: id(60), source_message_id: id(14), expected_code: 'Z02', due_at: '2026-10-06T15:30:00Z', status,
    metadata: { anchorType: 'actual_accepted_smtp_observed_at', anchorAt: '2026-10-06T14:50:00Z', timerKind: 'internal_sender_watch', remoteReceiptKnown: false } } } as unknown as Parameters<typeof deriveEdielProcessNextAction>[0])
  it('säger att Z01 avvisades och att en ny ska sändas av en person', () => {
    expect(next('rejected')).toMatchObject({ cause: 'business_response_rejected', automaticResendAllowed: false })
    expect(next('rejected').summary).toContain('rätta uppgifterna och sänd en ny Z01 med nytt meddelande-id. Ingen automatisk omsändning.')
  })
  it('säger det inte medan svaret väntas', () => {
    expect(next('pending')).toMatchObject({ waitingFor: ['Z02_or_negative_APERAK'] })
    expect(next('pending').summary).not.toContain('avvisade Z01')
  })
})

it('F02 avvisar en återanvänd nyckel med fel kund, bolag, anläggning eller typ', async () => {
  const { isSameZ01 } = await import('@/lib/onboarding/openZ01')
  const input = {companyId:OWN,customerId:CUSTOMER,siteId:SITE,meteringPointId:POINT}
  const own = rejected({status:'draft',blocker_code:null,sent_at:null,ediel_message_id:null})
  expect(isSameZ01(own,input)).toBe(true)
  for(const patch of [{company_id:OTHER},{company_id:id(21660)},{customer_id:id(26)},{site_id:id(27)},{request_type:'current_supplier_contract_info'}]) {
    expect(isSameZ01({...own,...patch},input)).toBe(false)
  }
})
it('en avvisning för en annan typ av begäran är inte en avvisad Z01',async()=>{
  const { isRejectedZ01Request } = await import('@/lib/onboarding/rejectedZ01')
  const other = rejected({request_type:'current_supplier_contract_info'})
  expect(isRejectedZ01Request(other)).toBe(false)
})
