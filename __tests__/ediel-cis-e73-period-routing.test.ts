import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ensureAndPrepareUtiltsFromDataRequest } from '@/lib/cis/edielAutomation'
import { runMeteringMarketDataAutopilot } from '@/lib/metering/monthlyAutopilot'
import { parseSourceReceiptInstant as instantMicros } from '@/lib/ediel/utilts/receivedSourceInventory'
import { preflightEdielPayload } from '@/lib/ediel/core/messageBuilder/payloadPreflight'

const io = vi.hoisted(() => {
  const companyId = 'c0200000-0000-4000-8000-000000000001'
  const otherCompanyId = 'c0200000-0000-4000-8000-000000000002'
  const state = {
    capabilities: [] as { message_family?: string; message_code?: string; id: string; valid_from: string; valid_to: string | null }[],
    omitCount: false,
    start: '2026-03-01', end: '2026-04-01',
    meteringCases: [] as { id: string; status: string }[],
    monthlyEnvironment: false, bilateral: true, legalCompany: companyId, sending: true as boolean | null, operating: 'test',
    existing: null as { id: string; company_id: string; communication_route_id: string } | null,
  }
  const point = { id: 'meter', customer_id: 'customer', site_id: 'site', customer_site_id: 'site', grid_owner_id: 'owner', status: 'active' }
  const request = () => ({
    id: 'request', company_id: companyId, customer_id: 'customer', site_id: 'site', metering_point_id: 'meter',
    grid_owner_id: 'owner', request_scope: 'meter_values', requested_period_start: state.start, requested_period_end: state.end,
    requested_at: '2026-11-19T12:00:00.000Z', external_reference: null, request_payload: {}, response_payload: {},
  })
  return {
    state, request, point, companyId, otherCompanyId,
    document: vi.fn(async () => 'document' as string | null),
    agreement: vi.fn<(_input: { stage: string }) => Promise<void>>(),
    task: vi.fn(async () => ({})),
    createRequest: vi.fn(async () => ({
      ...request(), authorization_document_id: 'document', automation_origin: 'metering_market_data_autopilot_v1',
      automation_key: 'meter-values:' + companyId + ':meter:2026-03',
      request_payload: { ediel_environment: 'test', communication_route_id: 'tgt-route' },
    })),
    createOutbound: vi.fn(async ({ communicationRouteId }: { communicationRouteId?: string | null }) => {
      const outbound = { id: 'own-outbound', company_id: companyId, communication_route_id: communicationRouteId ?? '' }
      state.existing = outbound
      return outbound
    }),
    findOutbound: vi.fn(async () => state.existing),
    legacyRoute: vi.fn(async () => ({ id: 'legacy-route' })),
    status: vi.fn(async () => ({})),
    governance: vi.fn(async () => undefined),
    route: vi.fn(async ({ preferredRouteId }: { preferredRouteId: string | null }) => ({
      route: { id: preferredRouteId ?? 'tgt-route' }, companyId, environment: 'test',
      routeRuntime: { route_profile_id: 'test-route-profile' },
      actor: { legalActorEdielId: '33333', tenantIdentity: { companyId: state.legalCompany, environment: 'test', legalEdielId: '33333' } },
      senderEdielId: '11111', receiverEdielId: '22222', applicationReference: '23-DDQ-E66-T',
    })),
    structure: vi.fn(async () => ({
      legalSupplier: '33333', legalNetwork: '44444', fields: { reportingFrequency: 'D', measurementMethod: 'Z04' }, resolution: 'PT15M',
    })),
    intent: vi.fn(async () => ({
      id: 'e73-intent', validationStatus: 'validated', interchangeReference: 'E7312345678901', messageReference: '1',
    })),
    finalize: vi.fn(async ({ draft }: { draft: {
      rawPayload: string; externalReference: string; outboundRequestId?: string; intentId?: string;
    } }) => ({
      id: 'e73-message', external_reference: draft.externalReference, outbound_request_id: draft.outboundRequestId,
    })),
    link: vi.fn(async () => ({})),
    queue: vi.fn(async (method: string, _args: Record<string, string>) => {
      if (method !== 'gridex_queue_prepared_supplier_e73_v1') throw new Error('Unexpected synthetic RPC ' + method)
      return { data: { message: { id: 'e73-message', outbound_request_id: state.existing?.id } }, error: null }
    }),
  }
})
const { state, companyId, otherCompanyId } = io

vi.mock('@/lib/ediel/utilts/e73LocationReview', () => ({ assertE73RequestAgreement: io.agreement, staffE73Document: io.document }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: io.queue,
    from(table: string) {
      if (table === 'tenant_message_capabilities') {
        // Preserve the actual query order. Exact count is over filtered rows,
        // even when the response contains only the first matching ID.
        const filters: Record<string, unknown> = {}
        let rows = io.state.bilateral ? io.state.capabilities : []
        let exact = false
        const capabilities = {
          select: (_fields: string, options?: { count: string }) => {
            exact = options?.count === 'exact'
            return capabilities
          },
          eq: (field: string, value: unknown) => {
            filters[field] = value
            if (field === 'message_family' || field === 'message_code') {
              rows = rows.filter(row => (row[field] ?? value) === value)
            }
            return capabilities
          },
          ilike: (field: 'message_family' | 'message_code', value: string) => {
            filters[field] = value
            rows = rows.filter(row => (row[field] ?? value).toUpperCase() === value)
            return capabilities
          },
          lte: (field: string, value: string) => {
            expect(field).toBe('valid_from')
            expect(value).toBe('2026-11-19T12:00:00.000Z')
            rows = rows.filter(row => instantMicros(row.valid_from)! <= instantMicros(value)!)
            return capabilities
          },
          or: (filter: string) => {
            const now = '2026-11-19T12:00:00.000Z'
            expect(filter).toBe('valid_to.is.null,valid_to.gt.' + now)
            rows = rows.filter(row => row.valid_to === null || instantMicros(row.valid_to)! > instantMicros(now)!)
            return capabilities
          },
          limit: async (n: number) => {
            expect(filters).toEqual({ company_id: companyId, environment: 'test', message_family: 'UTILTS',
              message_code: 'E73', direction: 'outbound', is_enabled: true, bilateral: true })
            return { data: rows.slice(0, n), count: exact && !io.state.omitCount ? rows.length : null, error: null }
          },
        }
        return capabilities
      }
      if (table === 'metering_request_cases') {
        const filters: unknown[][] = []
        const cases = {
          select: () => cases,
          eq: (field: string, value: unknown) => { filters.push(['eq', field, value]); return cases },
          lt: (field: string, value: unknown) => { filters.push(['lt', field, value]); return cases },
          gt: (field: string, value: unknown) => { filters.push(['gt', field, value]); return cases },
          limit: async () => {
            expect(filters).toEqual([['eq', 'company_id', companyId], ['eq', 'metering_point_id', 'meter'],
              ['lt', 'period_start', '2026-03-31T22:00:00.000Z'], ['gt', 'period_end', '2026-02-28T23:00:00.000Z']])
            return { data: io.state.meteringCases, error: null }
          },
        }
        return cases
      }
      const query = {
        select: () => query, eq: () => query, in: () => query, order: () => query,
        or: (filter: string) => {
          expect(table).toBe('communication_routes')
          expect(filter).toBe(`company_id.is.null,company_id.eq."${companyId}"`)
          return query
        },
        range: async () => ({ data: [io.point], error: null }),
        limit: async () => { throw new Error('Unexpected synthetic pagination on ' + table) },
        maybeSingle: async () => ({
          data: table === 'metering_request_settings' ? io.state.sending === null ? null : { sending_enabled: io.state.sending }
            : table === 'companies' ? { id: companyId, operating_environment: io.state.operating }
            : table === 'grid_owner_data_requests' ? io.request() : { company_id: companyId, is_active: true, target_system: 'TGT' },
          error: null,
        }),
      }
      if (!['metering_request_settings', 'companies', 'grid_owner_data_requests', 'metering_points', 'communication_routes'].includes(table)) {
        throw new Error('Unexpected synthetic read of ' + table)
      }
      return query
    },
  },
}))
vi.mock('@/lib/cis/db', () => ({
  createGridOwnerDataRequest: io.createRequest, createOutboundRequest: io.createOutbound,
  findOpenOutboundBySource: io.findOutbound, updateGridOwnerDataRequestStatus: io.status,
}))
vi.mock('@/lib/cis/db-routes', () => ({ findBestCommunicationRoute: io.legacyRoute }))
vi.mock('@/lib/customers/dataTasks', () => ({ createCustomerDataTask: io.task }))
vi.mock('@/lib/masterdata/db', () => ({
  getCustomerSiteById: async () => ({ site_type: 'consumption', grid_area_code: 'TES' }),
  getMeteringPointById: async () => ({ meter_point_id: '735999260731000007' }),
  getGridOwnerById: async () => ({ owner_code: 'TES', ediel_id: '44444' }),
}))
vi.mock('@/lib/metering/validation', () => ({
  evaluateMeteringCompletenessForMonth: async () => ({ issues: [{ code: 'metering_values_missing' }] }),
}))
// Leveransperioderna prövas i monthly-metering-windows. Här gäller hela månaden.
vi.mock('@/lib/billing/deliveryMeteringPeriods', () => ({ deliveryMeteringPeriods: async () => new Map() }))
vi.mock('@/lib/metering/contractMeteringResolution', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/metering/contractMeteringResolution')>(),
  loadMeteringResolutionRequirements: async () => new Map(),
}))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: io.governance }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: io.intent }))
vi.mock('@/lib/ediel/flows/routeDecisionContext', () => ({ resolveDecisionBackedOutboundContext: io.route }))
vi.mock('@/lib/ediel/sources/dataRequestStructure', () => ({ requireDataRequestStructure: io.structure }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: vi.fn(), linkEdielMessage: io.link }))
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: async () => 'E5SE5A' }))
vi.mock('@/lib/ediel/core/referenceRegistry', async importOriginal => {
  // The period/owner test uses a valid synthetic BGM. Automatic document
  // identity has separate evidence and remains outside the requested change.
  const actual = await importOriginal<typeof import('@/lib/ediel/core/referenceRegistry')>()
  return { ...actual, buildCanonicalOutboundReferences: (input: Parameters<typeof actual.buildCanonicalOutboundReferences>[0]) => ({
    ...actual.buildCanonicalOutboundReferences(input), externalReference: 'E73-SYNTHETIC-DOC',
  }) }
})
vi.mock('@/lib/ediel/orchestrator', async () => {
  const { prepareAndQueueUtiltsE73 } = await import('@/lib/ediel/flows/utiltsSupplierRequest')
  return { prepareAndQueueUtiltsE73 }
})
// Canonical finalization and transport are declared I/O ports. Keep the
// actual shared environment lookup and find-or-create behavior below.
vi.mock('@/lib/ediel/core/kernel', () => ({
  finalizeCanonicalOutboundDraft: vi.fn(), resolveCanonicalOutboundContext: vi.fn(),
}))
vi.mock('@/lib/ediel/flows/shared', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/ediel/flows/shared')>()
  return {
    ...actual,
    makeServerClient: async () => ({}),
    finalizeOutboundDraft: io.finalize,
  }
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-19T12:00:00Z'))
  vi.clearAllMocks()
  io.agreement.mockReset().mockResolvedValue(undefined)
  Object.assign(state, { start: '2026-03-01', end: '2026-04-01', monthlyEnvironment: false,
    capabilities: [{ id: 'bilateral-e73', valid_from: '2026-11-18T00:00:00Z', valid_to: null }], omitCount: false,
    bilateral: true, legalCompany: companyId, existing: null, meteringCases: [], sending: true, operating: 'test' })
  io.document.mockReset().mockResolvedValue('document')
  vi.stubGlobal('fetch', async () => { throw new Error('Network access is outside this synthetic fixture') })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const monthly = () => runMeteringMarketDataAutopilot({
  companyId, billingMonth: '2026-03', actorUserId: 'actor',
  communicationRouteByPoint: new Map([[state.monthlyEnvironment ? 'meter' : 'different-point', 'tgt-route']]),
})
const direct = (code: 'E66' | 'E73' = 'E73') => ensureAndPrepareUtiltsFromDataRequest({
  actorUserId: 'actor', dataRequestId: 'request', utiltsCode: code, communicationRouteId: 'tgt-route',
})

function expectNoOutbound() {
  expect(io.createOutbound).not.toHaveBeenCalled()
  expect(io.intent).not.toHaveBeenCalled()
  expect(io.finalize).not.toHaveBeenCalled()
  expect(io.link).not.toHaveBeenCalled()
  expect(io.queue).not.toHaveBeenCalled()
  expect(io.status).not.toHaveBeenCalled()
}

it.each(['absent', 'other point', 'blank'])('leaves the monthly key available with route %s', async mode => {
  const result = mode === 'other point' ? await monthly() : await runMeteringMarketDataAutopilot({
    companyId, billingMonth: '2026-03', actorUserId: 'actor',
    ...(mode === 'blank' ? { communicationRouteByPoint: new Map([['meter', '  ']]) } : {}),
  })
  expect(result.decisions).toMatchObject([{ decision: 'REVIEW', error: expect.stringContaining('environment_not_resolved') }])
  expect(io.createRequest).not.toHaveBeenCalled()
  expect(io.task).toHaveBeenCalledOnce()
  expect(io.route).not.toHaveBeenCalled()
  expectNoOutbound()
})

const unrouted = () => runMeteringMarketDataAutopilot({ companyId, billingMonth: '2026-03', actorUserId: 'actor' })

it('uses the company’s own route to the exact grid owner when the monthly job names no route', async () => {
  io.legacyRoute.mockResolvedValueOnce({ id: 'tgt-route', grid_owner_id: 'owner' } as never)
  expect((await unrouted()).decisions).toMatchObject([{ decision: 'RETRY', dataRequestId: 'request' }])
  expect(io.legacyRoute).toHaveBeenCalledExactlyOnceWith({ companyId, requestType: 'meter_values', gridOwnerId: 'owner', environment: 'test' })
  expect(io.createOutbound).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ communicationRouteId: 'tgt-route' }))
})

it.each(['test', 'production'])('looks only for the route of the company’s own mode %s', async operating => {
  state.operating = operating
  io.legacyRoute.mockResolvedValueOnce({ id: 'tgt-route', grid_owner_id: 'owner' } as never)
  await unrouted()
  expect(io.legacyRoute).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ environment: operating }))
})

it.each([false, null])('makes a task instead of a request while automatic sending is %s for the company', async sending => {
  state.sending = sending
  state.monthlyEnvironment = true
  expect((await monthly()).decisions).toMatchObject([{ decision: 'REVIEW' }])
  expect(io.task).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId, meteringPointId: 'meter', description: expect.stringMatching(/^Begär mätvärden för 2026-03\./) }))
  expect(io.document).not.toHaveBeenCalled()
  expect(io.createRequest).not.toHaveBeenCalled()
  expectNoOutbound()
  // Personalens egen begäran påverkas inte av inställningen.
  await expect(direct()).resolves.toMatchObject({ id: 'e73-message' })
})

it('makes no new request while a metering case is open for the same month', async () => {
  state.monthlyEnvironment = true
  state.meteringCases = [{ id: 'case', status: 'open' }]
  expect((await monthly()).decisions).toMatchObject([{ decision: 'REVIEW' }])
  expect(io.document).not.toHaveBeenCalled()
  expect(io.createRequest).not.toHaveBeenCalled()
  expectNoOutbound()
})

it('saves no request when the agreement or power of attorney is missing', async () => {
  state.monthlyEnvironment = true
  io.document.mockRejectedValueOnce(new Error('utilts_e73_agreement_required'))
  expect((await monthly()).decisions).toMatchObject([{ decision: 'REVIEW', error: expect.stringContaining('giltigt avtal') }])
  expect(io.createRequest).not.toHaveBeenCalled()
  expectNoOutbound()
})

it.each([
  ['a general route', async () => ({ id: 'tgt-route', grid_owner_id: null })],
  ['two candidate routes', async () => { throw new Error('communication_route_ambiguous:unspecified:grid_owner:a,b') }],
])('keeps the review when only %s exists', async (_name, route) => {
  io.legacyRoute.mockImplementationOnce(route as never)
  expect((await unrouted()).decisions).toMatchObject([{ decision: 'REVIEW' }])
  expect(io.createRequest).not.toHaveBeenCalled()
  expect(io.task).toHaveBeenCalledOnce()
  expectNoOutbound()
})

it('does not allocate an outbound for the monthly job’s invalid stored period with a qualified environment port', async () => {
  state.monthlyEnvironment = true
  state.end = state.start
  const result = await monthly()
  expect(result.decisions).toMatchObject([{ decision: 'REVIEW', error: 'utilts_e73_delivery_period_invalid' }])
  expect(io.route).toHaveBeenCalledOnce()
  expect(io.structure).not.toHaveBeenCalled()
  expectNoOutbound()
})

it('rejects an invalid manually selected period before any outbound begins', async () => {
  state.end = state.start
  await expect(direct()).rejects.toThrow('utilts_e73_delivery_period_invalid')
  expect(io.route).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId, preferredRouteId: 'tgt-route', environment: 'test' }))
  expect(io.structure).not.toHaveBeenCalled()
  expectNoOutbound()
})

it('uses the same qualified route for the monthly candidate and its outbound row', async () => {
  state.monthlyEnvironment = true
  const result = await monthly()
  expect(result.decisions).toMatchObject([{ decision: 'RETRY', dataRequestId: 'request' }])
  expect(io.createRequest).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    authorizationDocumentId: 'document',
    requestPayload: expect.objectContaining({ ediel_environment: 'test', communication_route_id: 'tgt-route' }),
    requestedPeriodStart: '2026-02-28T23:00:00.000Z',
    requestedPeriodEnd: '2026-03-31T22:00:00.000Z',
  }))
  expect(io.createOutbound).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    sourceId: 'request', communicationRouteId: 'tgt-route',
  }))
  expect(io.intent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    operationId: 'request', communicationRouteId: 'tgt-route', routeProfileId: 'test-route-profile',
  }))
  expect(io.finalize.mock.calls[0][0].draft).toMatchObject({ intentId: 'e73-intent', outboundRequestId: 'own-outbound' })
  expect(io.queue).toHaveBeenCalledExactlyOnceWith('gridex_queue_prepared_supplier_e73_v1', {
    p_company_id: companyId, p_actor_user_id: 'actor', p_request_id: 'request', p_environment: 'test', p_message_id: 'e73-message',
  })
})

function expiredCapabilities(count: number) {
  return Array.from({ length: count }, (_, day) => ({
    id: 'old-' + day, valid_from: new Date(Date.UTC(2026, 9, day + 1)).toISOString(),
    valid_to: '2026-11-19T12:00:00.000Z',
  }))
}

it('uses the same case-insensitive family and code as the E73 database check', async () => {
  const grant = state.capabilities[0]
  state.capabilities = [
    { ...grant, message_family: 'Utilts', message_code: 'e73' },
    { ...grant, id: 'other-code', message_code: 'E730' },
    { ...grant, id: 'other-family', message_family: 'UTILTSX' },
  ]
  await expect(direct()).resolves.toMatchObject({ id: 'e73-message' })
})

it.each([{ message_family: 'utilts' }, { message_code: 'e73' }])(
  'blocks an E73 duplicate differing in case %j before routing', async variant => {
    state.capabilities.push({ ...state.capabilities[0], id: 'duplicate', ...variant })
    await expect(direct()).rejects.toThrow('utilts_e73_bilateral_capability_ambiguous:2')
    expect(io.route).not.toHaveBeenCalled()
    expectNoOutbound()
  },
)

it('selects the sole current E73 capability after 20 expired rows', async () => {
  state.capabilities.unshift(...expiredCapabilities(20))
  await expect(direct()).resolves.toMatchObject({ id: 'e73-message' })
  expect(io.route).toHaveBeenCalledWith(expect.objectContaining({
    payload: expect.objectContaining({ bilateralCapabilityId: 'bilateral-e73' }),
  }))
})

it('rejects two current E73 capabilities separated by 19 expired rows before draft creation', async () => {
  state.capabilities.push(...expiredCapabilities(19), {
    id: 'also-current', valid_from: '2026-11-01T00:00:00Z', valid_to: '2026-12-01T00:00:00Z',
  })
  await expect(direct()).rejects.toThrow('utilts_e73_bilateral_capability_ambiguous:2')
  expect(io.route).not.toHaveBeenCalled()
  expectNoOutbound()
})

it('requires the exact count even with one returned E73 capability', async () => {
  state.omitCount = true
  await expect(direct()).rejects.toThrow('utilts_e73_bilateral_capability_incomplete')
  expect(io.route).not.toHaveBeenCalled()
  expectNoOutbound()
})

it.each([
  ['future start', '2026-11-19T12:00:00.000001+00:00', null],
  ['exclusive end', '2026-11-19T10:00:00Z', '2026-11-19T13:00:00+01:00'],
] as const)('rejects an inactive E73 capability with %s', async (_label, start, end) => {
  state.capabilities = [{ id: 'inactive', valid_from: start, valid_to: end }]
  await expect(direct()).rejects.toThrow('utilts_e73_bilateral_capability_missing:test')
  expect(io.route).not.toHaveBeenCalled()
  expectNoOutbound()
})

it('allows the exact inclusive E73 start and a one-microsecond remaining period', async () => {
  state.capabilities = [{ id: 'current', valid_from: '2026-11-19T13:00:00+01:00', valid_to: '2026-11-19T12:00:00.000001Z' }]
  await expect(direct()).resolves.toMatchObject({ id: 'e73-message' })
})

it('keeps a missing capability and a cross-company legal route ahead of an invalid period', async () => {
  state.end = state.start
  state.bilateral = false
  await expect(direct()).rejects.toThrow('utilts_e73_bilateral_capability_missing:test')
  expect(io.route).not.toHaveBeenCalled()
  expectNoOutbound()
  state.bilateral = true
  state.legalCompany = otherCompanyId
  await expect(direct()).rejects.toThrow('utilts_data_request_legal_source_scope_required')
  expect(io.structure).not.toHaveBeenCalled()
  expectNoOutbound()
})

it.each(['new', 'reuse', 'foreign'] as const)('preserves an explicitly routed valid E73 with a %s outbound candidate', async kind => {
  if (kind !== 'new') state.existing = {
    id: kind === 'foreign' ? 'foreign-outbound' : 'existing-outbound',
    company_id: kind === 'foreign' ? otherCompanyId : companyId, communication_route_id: 'tgt-route',
  }
  const expectedOutboundId = kind === 'reuse' ? 'existing-outbound' : 'own-outbound'
  await expect(direct()).resolves.toMatchObject({ id: 'e73-message', outbound_request_id: expectedOutboundId })
  const raw = io.finalize.mock.calls[0][0].draft.rawPayload
  expect(raw).toContain('DTM+324:202603010000202604010000:719')
  expect(preflightEdielPayload({ rawPayload: raw, messageStandard: 'edifact', mode: 'send' }).issues).toEqual([])
  expect(io.finalize.mock.calls[0][0].draft).toMatchObject({ intentId: 'e73-intent', outboundRequestId: expectedOutboundId })
  expect(io.queue).toHaveBeenCalledExactlyOnceWith('gridex_queue_prepared_supplier_e73_v1', {
    p_company_id: companyId, p_actor_user_id: 'actor', p_request_id: 'request', p_environment: 'test', p_message_id: 'e73-message',
  })
  if (kind === 'reuse') expect(io.createOutbound).not.toHaveBeenCalled()
  else expect(io.createOutbound).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    sourceId: 'request', communicationRouteId: 'tgt-route', actorUserId: 'actor',
  }))
})

it('keeps the supplier E66 refusal and neither prepares nor allocates an outbound', async () => {
  await expect(direct('E66')).rejects.toThrow('E66 är en mätvärdesleverans')
  expect(io.governance).not.toHaveBeenCalled()
  expectNoOutbound()
})

it('AV07 checks the routed E73 before intent, finalization and enqueue in that order', async () => {
  await expect(direct()).resolves.toMatchObject({ id: 'e73-message' })
  expect(io.agreement.mock.calls.map(([input]) => input.stage)).toEqual(['prepare', 'draft', 'queue'])
  const [prepare, draft, queue] = io.agreement.mock.invocationCallOrder
  expect(prepare).toBeLessThan(io.intent.mock.invocationCallOrder[0])
  expect(io.intent.mock.invocationCallOrder[0]).toBeLessThan(io.createOutbound.mock.invocationCallOrder[0])
  expect(io.createOutbound.mock.invocationCallOrder[0]).toBeLessThan(draft)
  expect(draft).toBeLessThan(io.finalize.mock.invocationCallOrder[0])
  expect(io.finalize.mock.invocationCallOrder[0]).toBeLessThan(queue)
  expect(queue).toBeLessThan(io.queue.mock.invocationCallOrder[0])
})

it('AV07 keeps an automated request in review if its qualified test route lacks an agreement', async () => {
  state.monthlyEnvironment = true
  io.agreement.mockRejectedValueOnce(new Error('fixture monthly agreement denied'))
  const result = await monthly()
  expect(result.decisions).toMatchObject([{ decision: 'REVIEW', error: 'Kontrollera begäran och kommunikationsvägen innan du försöker igen.' }])
  expect(JSON.stringify([result,io.task.mock.calls])).not.toContain('fixture monthly agreement denied')
  expect(io.agreement.mock.calls.map(([input]) => input.stage)).toEqual(['prepare'])
  expect(io.task).toHaveBeenCalledOnce()
  expectNoOutbound()
})

it.each([
  { automation_origin: 'staff_bulk_metering_v1' },
  { automation_key: 'different' },
  { request_payload: { ediel_environment: 'production', communication_route_id: 'tgt-route' } },
  { request_payload: { ediel_environment: 'test', communication_route_id: 'other' } },
])('holds a reused monthly key with mismatching source %j', async patch => {
  state.monthlyEnvironment = true
  const created = await io.createRequest.getMockImplementation()!()
  io.createRequest.mockResolvedValueOnce({ ...created, ...patch })
  expect((await monthly()).decisions[0].decision).toBe('REVIEW')
  expect(io.task).toHaveBeenCalledOnce()
  expect(io.route).not.toHaveBeenCalled()
  expectNoOutbound()
})
