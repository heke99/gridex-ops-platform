import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { prepareAndQueueUtiltsE73, resolveE73AgreementRequest } from '@/lib/ediel/flows/utiltsSupplierRequest'
import { preflightEdielPayload } from '@/lib/ediel/core/messageBuilder/payloadPreflight'
import { prodatMarketMinuteToUtc } from '@/lib/ediel/prodat/render/dates'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

const probe = vi.hoisted(() => {
  const state = { start: '' as string | null, end: '' as string | null, legalCompany: 'tenant-1', storedRequest: null as Record<string, unknown> | null, applicationReference: '23-DDQ-E66-T' }
  const effects = {
    agreement: vi.fn<(_input: { stage: string }) => Promise<unknown>>(),
    actor: vi.fn(async () => undefined),
    original: vi.fn<(_method: string, _args: Record<string, unknown>) => Promise<unknown>>(),
    governance: vi.fn(async () => {}),
    request: vi.fn(async () => ({
      requested_at: '2026-11-19T12:00:00Z',
      ...(state.storedRequest ?? {
        id: 'request-1', company_id: 'tenant-1', customer_id: 'customer', site_id: 'site',
        metering_point_id: 'meter', grid_owner_id: 'owner', request_scope: 'meter_values',
        requested_period_start: state.start, requested_period_end: state.end, request_payload: {},
      }),
    })),
    route: vi.fn(async () => ({
      route: { id: 'route-1' }, companyId: 'tenant-1', environment: 'test',
      routeRuntime: { route_profile_id: 'profile-1' },
      actor: { legalActorEdielId: '33333', tenantIdentity: { companyId: state.legalCompany, environment: 'test', legalEdielId: '33333' } },
      senderEdielId: '11111', receiverEdielId: '22222', applicationReference: state.applicationReference,
    })),
    structure: vi.fn(async () => ({
      legalSupplier: '33333', legalNetwork: '44444', fields: { reportingFrequency: 'D', measurementMethod: 'quarter_hour' }, resolution: 'PT15M',
    })),
    intent: vi.fn(async () => ({ id: 'intent-1', validationStatus: 'validated', interchangeReference: 'E7312345678901', messageReference: '1' })),
    makeOutbound: vi.fn(async () => ({ id: 'outbound-1' })),
    finalize: vi.fn(async ({ draft }: { draft: { rawPayload: string; externalReference: string } }) => ({
      id: 'message-1', external_reference: draft.externalReference,
    })),
    link: vi.fn(async () => {}),
    queue: vi.fn(async (_rpc: string, _payload: Record<string, unknown>) => ({ data: { message: { id: 'message-1', external_reference: 'E73REQUEST1' } }, error: null })),
    status: vi.fn(async () => {}),
    event: vi.fn(async () => {}),
  }
  return { state, effects }
})
const {state, effects} = probe
// AV07. The request boundary and the disagreement outcomes are simulated.
// The agreement reader has separate tests against the selected bilateral row.
vi.mock('@/lib/ediel/utilts/e73LocationReview', () => ({ assertE73RequestAgreement: probe.effects.agreement }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: probe.effects.actor }))
vi.mock('@/lib/supabase/service', () => {
  const query = {
    select: () => query,
    eq: () => query,
    ilike: () => query,
    lte: () => query,
    or: () => query,
    limit: async () => ({ data: [{ id: 'cap-e73' }], count: 1, error: null }),
  }
  return { supabaseService: { from: () => query, rpc: (method: string, args: Record<string, unknown>) =>
    method === 'gridex_read_customer_calendar_e73_original_v1'
      ? probe.effects.original(method, args) : probe.effects.queue(method, args) } }
})
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: async () => 'E5SE5A' }))
vi.mock('@/lib/masterdata/db', () => ({
  getCustomerSiteById: async () => ({ site_type:'consumption', grid_area_code:'TES' }),
  getMeteringPointById: async () => ({ meter_point_id:'735999260731000007' }),
  getGridOwnerById: async () => ({ owner_code:'TES', ediel_id:'44444' }),
}))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: probe.effects.governance }))
vi.mock('@/lib/ediel/flows/shared', () => ({
  ensureActorUserId: (actor: string) => actor,
  makeServerClient: async () => ({}),
  getGridOwnerDataRequestById: probe.effects.request,
  resolveOutboundRuntimeEnvironment: async () => 'test',
  findOrCreateDataRequestOutbound: probe.effects.makeOutbound,
  finalizeOutboundDraft: probe.effects.finalize,
}))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: probe.effects.intent }))
vi.mock('@/lib/ediel/flows/routeDecisionContext', () => ({ resolveDecisionBackedOutboundContext: probe.effects.route }))
vi.mock('@/lib/ediel/sources/dataRequestStructure', () => ({ requireDataRequestStructure: probe.effects.structure }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: probe.effects.event, linkEdielMessage: probe.effects.link }))
vi.mock('@/lib/cis/db', () => ({ updateGridOwnerDataRequestStatus: probe.effects.status }))

const run = (start: string | null, end: string | null) => {
  state.start = start
  state.end = end
  return prepareAndQueueUtiltsE73({ actorUserId: 'actor-auth', gridOwnerDataRequestId: 'request-1', environment: 'test' })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-19T12:00:00Z'))
  vi.clearAllMocks()
  effects.agreement.mockReset().mockResolvedValue(undefined)
  effects.original.mockReset().mockRejectedValue(new Error('Unexpected customer calendar lookup'))
  state.legalCompany = 'tenant-1'
  state.storedRequest = null
  state.applicationReference = '23-DDQ-E66-T'
  vi.stubGlobal('fetch', async () => { throw new Error('Network access is outside this synthetic E73 fixture') })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function expectNoRequestEffects() {
  expect(effects.original).not.toHaveBeenCalled()
  for (const effect of [effects.intent, effects.makeOutbound, effects.finalize, effects.link, effects.queue, effects.status, effects.event]) {
    expect(effect).not.toHaveBeenCalled()
  }
}

it.each([
  ['equal stored dates', '2026-07-01', '2026-07-01'],
  ['reversed stored dates', '2026-07-02', '2026-07-01'],
  ['distinct instants in the same wire minute', '2026-07-01T00:00:01+01:00', '2026-07-01T00:00:59+01:00'],
  ['equivalent instants with different offsets', '2026-07-01T00:00:00+02:00', '2026-06-30T23:00:00+01:00'],
  ['a missing end date', '2026-07-01', null],
  ['an impossible calendar day', '2026-02-30', '2026-03-02'],
])('rejects %s before structure selection and outbound effects', async (_name, start, end) => {
  await expect(run(start, end)).rejects.toThrow('utilts_e73_delivery_period_invalid')
  expect(effects.route).toHaveBeenCalledTimes(1)
  expect(effects.structure).not.toHaveBeenCalled()
  expectNoRequestEffects()
})

it.each([
  ['one market calendar day', '2026-07-01', '2026-07-02', '202607010000202607020000'],
  ['one Swedish spring-transition day', '2026-03-29T00:00:00+01:00', '2026-03-30T00:00:00+02:00', '202603290000202603292300'],
  ['one Swedish autumn-transition day', '2026-10-25T00:00:00+02:00', '2026-10-26T00:00:00+01:00', '202610242300202610260000'],
])('preserves %s in the real wire and existing queue workflow', async (_name, start, end, period719) => {
  await expect(run(start, end)).resolves.toHaveProperty('id', 'message-1')
  const payload = effects.finalize.mock.calls[0][0].draft.rawPayload
  expect(payload).toContain('DTM+324:' + period719 + ':719')
  expect(payload).toContain('DTM+735:?+0100:406')
  expect(preflightEdielPayload({ rawPayload: payload, messageStandard: 'edifact', mode: 'send' }).issues).toEqual([])
  expect(effects.structure).toHaveBeenCalledWith(expect.objectContaining({ periodStart: start, periodEnd: end }))
  expect(effects.makeOutbound).toHaveBeenCalledTimes(1)
  expect(effects.intent).toHaveBeenCalledWith(expect.objectContaining({
    supplierE73InsertOnly: true, companyId: 'tenant-1', routeProfileId: 'profile-1',
    operationId: 'request-1', idempotencyKey: 'utilts-e73:request-1',
  }))
  expect(effects.finalize).toHaveBeenCalledWith(expect.objectContaining({draft:expect.objectContaining({
    intentId: 'intent-1', sourceOperationId: 'request-1', interchangeReference: 'E7312345678901',
  })}))
  expect(effects.finalize.mock.invocationCallOrder[0]).toBeLessThan(effects.queue.mock.invocationCallOrder[0])

  expect(effects.queue).toHaveBeenCalledExactlyOnceWith('gridex_queue_prepared_supplier_e73_v1', {
    p_company_id: 'tenant-1', p_actor_user_id: 'actor-auth', p_request_id: 'request-1',
    p_environment: 'test', p_message_id: 'message-1',
  })
  expect(effects.status).not.toHaveBeenCalled()
})

it('preserves the legal-source denial ahead of a malformed period', async () => {
  state.legalCompany = 'other-company'
  await expect(run('2026-07-01', '2026-07-01')).rejects.toThrow('utilts_data_request_legal_source_scope_required')
  expect(effects.structure).not.toHaveBeenCalled()
  expectNoRequestEffects()
})

function storedMonthlyRequest(month: string) {
  const {start, end, timeZone} = stockholmMonthBounds(month)
  return {
    id: 'request-1', company_id: 'tenant-1', customer_id: 'customer', site_id: 'site',
    metering_point_id: 'meter', grid_owner_id: 'owner', request_scope: 'meter_values',
    automation_origin: 'metering_market_data_autopilot_v1',
    automation_key: 'meter-values:tenant-1:meter:' + month,
    // The RPC casts the top-level fields to DATE and retains the two original
    // UTC instants in the request's JSON object.
    requested_period_start: start.slice(0, 10),
    requested_period_end: end.slice(0, 10),
    request_payload: {
      billing_month: month,
      time_zone: timeZone,
      requested_period_start: start,
      requested_period_end: end,
    },
  }
}

it.each([
  ['2028-02', '202802010000202803010000'],
  ['2028-03', '202803010000202803312300'],
  ['2028-04', '202803312300202804302300'],
  ['2028-07', '202806302300202807312300'],
])('renders the exact stored Swedish month %s in the qualified E73', async (month, expected719) => {
  const request = storedMonthlyRequest(month)
  state.storedRequest = request
  await expect(run(null, null)).resolves.toHaveProperty('id', 'message-1')
  const input = effects.finalize.mock.calls[0][0]
  const raw = input.draft.rawPayload
  expect(raw).toContain('DTM+735:?+0100:406')
  const match = raw.match(/DTM\+324:(\d{12})(\d{12}):719/)
  expect(match?.[0]).toBe('DTM+324:' + expected719 + ':719')
  const periodStart = request.request_payload.requested_period_start
  const periodEnd = request.request_payload.requested_period_end
  expect(prodatMarketMinuteToUtc(match?.[1])).toBe(periodStart)
  expect(prodatMarketMinuteToUtc(match?.[2])).toBe(periodEnd)
  expect(effects.structure).toHaveBeenCalledWith(expect.objectContaining({
    periodStart, periodEnd,
  }))
  expect(input).toMatchObject({ duplicateCheck: {
    sourceId: request.id, periodStart: request.requested_period_start, periodEnd: request.requested_period_end,
  } })
  expect(preflightEdielPayload({ rawPayload: raw, messageStandard: 'edifact', mode: 'send' }).issues).toEqual([])
  expect(effects.makeOutbound).toHaveBeenCalledTimes(1)
  expect(effects.queue).toHaveBeenCalledTimes(1)
})

it.each([
  ['another scope key', { automation_key: 'meter-values:other:meter:2028-07' }, {}],
  ['a non-metering request scope', { request_scope: 'billing_underlay' }, { requestedMessageCode: 'E66' }],
  ['a different stored day', { requested_period_start: '2028-07-01' }, {}],
  ['an incomplete period', {}, { requested_period_end: null }],
  ['a mismatched billing month', {}, { billing_month: '2028-06' }],
  ['an invalid billing month', {}, { billing_month: '2028-13' }],
  ['a different calendar zone', {}, { time_zone: 'UTC' }],
  ['an adjusted instant', {}, { requested_period_start: '2028-06-30T23:00:00.000Z' }],
] as const)('holds the monthly request before side effects if it has %s', async (_label, columns, payload) => {
  const row = storedMonthlyRequest('2028-07')
  state.storedRequest = { ...row, ...columns, request_payload: { ...row.request_payload, ...payload } }
  await expect(run(null, null)).rejects.toThrow('utilts_e73_monthly_period_source_mismatch')
  expect(effects.structure).not.toHaveBeenCalled()
  expectNoRequestEffects()
})

it.each([
  ['E66', '23-DDQ-E66-T'],
  ['S02', '23-DDQ-S02-S'],
])('retains explicit manual E73 dates for %s with an unrelated billing month', async (requestedMessageCode, applicationReference) => {
  const row = storedMonthlyRequest('2028-07')
  state.applicationReference = applicationReference
  state.storedRequest = { ...row, automation_origin: null, automation_key: null,
    request_payload: { ...row.request_payload, requestedMessageCode },
    requested_period_start: '2028-07-01', requested_period_end: '2028-07-02' }
  await expect(run(null, null)).resolves.toHaveProperty('id', 'message-1')
  const raw = effects.finalize.mock.calls[0][0].draft.rawPayload
  expect(raw).toContain('DTM+324:202807010000202807020000:719')
  expect(raw).toContain('RFF+' + requestedMessageCode + "'")
})


it('leaves a conflicting earlier original and request status with the canonical owner', async () => {
  state.storedRequest = storedMonthlyRequest('2028-03')
  effects.finalize.mockRejectedValueOnce(new Error('canonical_outbound_existing_operation_wire_conflict'))
  await expect(run(null, null)).rejects.toThrow('canonical_outbound_existing_operation_wire_conflict')
  expect(effects.finalize).toHaveBeenCalledTimes(1)
  for (const effect of [effects.link, effects.queue, effects.status, effects.event]) {
    expect(effect).not.toHaveBeenCalled()
  }
})

it.each([
  { requestedMessageCode: 'E66', requested_message_code: 'S02' },
  { requestedMessageCode: 'E66', requestedApplication: 'S02' },
  { requested_message_code: 'E66', requestedApplication: 'S02' },
  { requestedMessageCode: 'S02', requested_message_code: 's02', requestedApplication: 'E66' },
])('rejects conflicting E73 source declarations before route selection %j', async request_payload => {
  state.storedRequest = { ...storedMonthlyRequest('2028-07'), automation_origin: null, request_payload }
  await expect(run(null, null)).rejects.toThrow('canonical_route_payload_conflict:requestedMessageCode')
  expect(effects.route).not.toHaveBeenCalled()
  expect(effects.structure).not.toHaveBeenCalled()
  expectNoRequestEffects()
})

it.each([
  { requestedMessageCode: '', requestedApplication: 'S02' },
  { requestedMessageCode: ['E66'] },
  { requestedMessageCode: 'E66', requestedApplication: null },
  { requested_message_code: '  ' },
  { requestedApplication: false },
  ['E66'],
  null,
])('never infers E66 from a malformed E73 declaration %j', async request_payload => {
  state.storedRequest = { ...storedMonthlyRequest('2028-07'), automation_origin: null, request_payload }
  await expect(run(null, null)).rejects.toThrow('utilts_e73_requested_message_required')
  expect(effects.route).not.toHaveBeenCalled()
  expectNoRequestEffects()
})

it.each(['customer_document_e73_calendar_v1', 'metering_market_data_autopilot_v1', 'staff_bulk_metering_v1'])(
  'checks the E73 target before automated original lookup or dispatch for %s', async automation_origin => {
    const row = storedMonthlyRequest('2028-07')
    state.storedRequest = { ...row, automation_origin, request_payload: {
      ...row.request_payload, ediel_environment: 'test', requestedMessageCode: 'E66', requestedApplication: 'S02',
    } }
    await expect(run(null, null)).rejects.toThrow('canonical_route_payload_conflict:requestedMessageCode')
    expect(effects.route).not.toHaveBeenCalled()
    expectNoRequestEffects()
  },
)

it.each(['E66', 'S02'])('preserves matching E73 target aliases for %s on the wire', async code => {
  state.applicationReference = code === 'E66' ? '23-DDQ-E66-T' : '23-DDQ-S02-S'
  state.storedRequest = { ...storedMonthlyRequest('2028-07'), automation_origin: null, automation_key: null,
    request_payload: { requestedMessageCode: code, requested_message_code: code.toLowerCase(), requestedApplication: ' ' + code } }
  await expect(run(null, null)).resolves.toHaveProperty('id', 'message-1')
  expect(effects.finalize.mock.calls[0][0].draft.rawPayload).toContain('RFF+' + code + "'")
})

it('rejects S02 before looking for a customer calendar E66 original', async () => {
  state.storedRequest = { ...storedMonthlyRequest('2028-07'), automation_origin: 'customer_document_e73_calendar_v1',
    automation_key: 'customer_document_e73_calendar_v1:doc:site:meter:owner:test:2028-07-01:2028-07-01',
    authorization_document_id: 'doc', requested_period_start: '2028-07-01', requested_period_end: '2028-07-01',
    request_payload: { requestedApplication: 'S02', ediel_environment: 'test',
      delivery_period_start: '2028-06-30T22:00:00.000Z', delivery_period_end: '2028-07-01T22:00:00.000Z' } }
  await expect(run(null, null)).rejects.toThrow('utilts_e73_customer_period_source_mismatch')
  expect(effects.route).not.toHaveBeenCalled()
  expectNoRequestEffects()
})

it.each([
  ['billing_underlay', {}],
  ['meter_values', { ediel_environment: 'production' }],
  ['meter_values', { ediel_environment: null }],
])('checks manual E73 scope %s and declared environment %j before creating drafts', async (request_scope, extra) => {
  state.storedRequest = { ...storedMonthlyRequest('2028-07'), automation_origin: null, automation_key: null, request_scope,
    request_payload: { requestedMessageCode: 'E66', ...extra } }
  await expect(run(null, null)).rejects.toThrow('supplier_e73_queue_source_mismatch')
  expect(effects.route).not.toHaveBeenCalled()
  expectNoRequestEffects()
})

it.each(['prepare', 'draft', 'queue'])('AV07 stops a manual E73 denial at %s before the next write', async stage => {
  effects.agreement.mockImplementation(async input => {
    if (input.stage === stage) throw new Error('fixture agreement held at ' + stage)
  })
  await expect(run('2026-07-01', '2026-07-02')).rejects.toThrow('fixture agreement held at ' + stage)
  const stages = ['prepare', 'draft', 'queue']
  expect(effects.agreement.mock.calls.map(([input]) => input.stage)).toEqual(stages.slice(0, stages.indexOf(stage) + 1))
  expect(effects.intent).toHaveBeenCalledTimes(stage === 'prepare' ? 0 : 1)
  expect(effects.makeOutbound).toHaveBeenCalledTimes(stage === 'prepare' ? 0 : 1)
  expect(effects.finalize).toHaveBeenCalledTimes(stage === 'queue' ? 1 : 0)
  for (const effect of [effects.queue, effects.original, effects.link, effects.status, effects.event]) {
    expect(effect).not.toHaveBeenCalled()
  }
})

function calendarRequest() {
  return { ...storedMonthlyRequest('2028-07'), automation_origin: 'customer_document_e73_calendar_v1',
    automation_key: 'customer_document_e73_calendar_v1:doc:site:meter:owner:test:2028-07-01:2028-07-01',
    authorization_document_id: 'doc', requested_period_start: '2028-07-01', requested_period_end: '2028-07-01',
    request_payload: { requestedMessageCode: 'E66', ediel_environment: 'test',
      delivery_period_start: '2028-06-30T22:00:00.000Z', delivery_period_end: '2028-07-01T22:00:00.000Z' } }
}

it('AV07 reuses an existing customer calendar original without a new agreement decision or write', async () => {
  state.storedRequest = calendarRequest()
  effects.original.mockResolvedValueOnce({ data: null, error: null })
  await run(null, null)
  const raw = effects.finalize.mock.calls[0][0].draft.rawPayload
  expect(raw).toContain('DTM+324:202806302300202807012300:719')
  expect(effects.agreement.mock.calls.map(([input]) => input.stage)).toEqual(['prepare', 'draft', 'queue'])
  const original = { id: 'message-1', raw_payload: raw }
  vi.clearAllMocks()
  effects.original.mockResolvedValueOnce({ data: original, error: null })
  await expect(run(null, null)).resolves.toEqual(original)
  expect(effects.original).toHaveBeenCalledOnce()
  expect(effects.actor).toHaveBeenCalledWith({ companyId: 'tenant-1', actorUserId: 'actor-auth', permission: 'communication.write' })
  for (const effect of [effects.agreement, effects.route, effects.intent, effects.makeOutbound, effects.finalize,
    effects.queue, effects.link, effects.status, effects.event]) expect(effect).not.toHaveBeenCalled()
})

it.each([true, false])('AV07 checks the sealed original before customer E73 queue recovery, held=%s', async held => {
  state.storedRequest = calendarRequest()
  effects.original.mockResolvedValueOnce({ data: null,
    error: { code: 'PT409', message: 'utilts_e73_original_queue_recovery_required' } })
  if (held) effects.agreement.mockRejectedValueOnce(new Error('fixture recovery denied'))
  if (held) await expect(run(null, null)).rejects.toThrow('fixture recovery denied')
  else await expect(run(null, null)).resolves.toMatchObject({ id: 'message-1' })
  const scope = { p_company_id: 'tenant-1', p_actor_user_id: 'actor-auth', p_request_id: 'request-1', p_environment: 'test' }
  expect(effects.original).toHaveBeenCalledExactlyOnceWith('gridex_read_customer_calendar_e73_original_v1',
    { ...scope, p_expected_route_id: null })
  expect(effects.agreement.mock.calls.map(([input]) => input.stage)).toEqual(['recovery'])
  expect(effects.original.mock.invocationCallOrder[0]).toBeLessThan(effects.agreement.mock.invocationCallOrder[0])
  if (held) expect(effects.queue).not.toHaveBeenCalled()
  else {
    expect(effects.queue).toHaveBeenCalledExactlyOnceWith('gridex_queue_prepared_supplier_e73_v1', { ...scope, p_message_id: null })
    expect(effects.agreement.mock.invocationCallOrder[0]).toBeLessThan(effects.queue.mock.invocationCallOrder[0])
  }
  for (const effect of [effects.route, effects.intent, effects.makeOutbound, effects.finalize, effects.link,
    effects.status, effects.event]) expect(effect).not.toHaveBeenCalled()
})

it('renders an independently qualified DGI structure with the legal parties, never the transport agent',async()=>{
  state.applicationReference='23-DGI-E66-T'
  const source={kind:'z14',sourceMessageId:'z14',sourceHash:'a'.repeat(64)}
  effects.agreement.mockResolvedValue({dgi:{legalSender:'33333',legalNetwork:'44444',resolution:'60',
    fields:{measurementMethod:'Z02',reportingFrequency:'D',productCode:'8716867000030'},source}})
  await run('2026-07-01','2026-07-02')
  expect(effects.structure).not.toHaveBeenCalled()
  const draft=effects.finalize.mock.calls[0][0].draft
  expect(draft.rawPayload).toContain("NAD+MS+33333:SVK:260'NAD+MR+44444:SVK:260'NAD+DGI'")
  expect(draft.rawPayload).toContain('STS+7++E23::260')
  expect(draft).toMatchObject({parsedPayload:{structuralSource:source,resolution:'60',measurementMethod:'Z02'}})
  expect(effects.agreement.mock.calls[1][0]).toMatchObject({stage:'draft',dgiSource:source})
})
it('stops a DGI request before intent when the Z14 structure is missing',async()=>{
  state.applicationReference='23-DGI-E66-T'
  await expect(run('2026-07-01','2026-07-02')).rejects.toThrow('utilts_e73_agreement_required')
  expect(effects.structure).not.toHaveBeenCalled()
  expectNoRequestEffects()
})

it.each([null, '', 'unknown', 'customer_document_e73_calendar_v1'])(
  'rejects a monthly key before route or original lookup after its origin changes to %s', async automation_origin => {
    state.storedRequest = { ...calendarRequest(), automation_origin, automation_key: storedMonthlyRequest('2028-07').automation_key }
    await expect(run(null, null)).rejects.toThrow('utilts_e73_monthly_period_source_mismatch')
    expect(effects.route).not.toHaveBeenCalled()
    expectNoRequestEffects()
  },
)

it.each(['missing', 'wrong BGM', 'duplicate BGM', 'changed period', 'duplicate period', 'duplicate offset'])(
  'holds a customer calendar original with %s before replay', async defect => {
    state.storedRequest = calendarRequest()
    effects.original.mockResolvedValueOnce({ data: null, error: null })
    await run(null, null)
    const raw: string = effects.finalize.mock.calls[0][0].draft.rawPayload
    const altered = defect === 'missing' ? null
      : defect === 'wrong BGM' ? raw.replace('BGM+E73', 'BGM+E66')
      : defect === 'duplicate BGM' ? raw.replace(/BGM\+[^']+'/u, '$&$&')
      : defect === 'changed period' ? raw.replace('202806302300', '202806302301')
      : raw.replace(defect === 'duplicate period' ? /DTM\+324[^']+'/u : /DTM\+735[^']+'/u, '$&$&')
    expect(altered).not.toBe(raw)
    vi.clearAllMocks()
    effects.original.mockResolvedValueOnce({ data: { id: 'message-1', raw_payload: altered }, error: null })
    await expect(run(null, null)).rejects.toThrow(defect === 'missing'
      ? 'utilts_e73_original_scope_mismatch' : 'utilts_e73_original_period_mismatch')
    expect(effects.original).toHaveBeenCalledOnce()
    for (const effect of [effects.agreement, effects.route, effects.intent, effects.makeOutbound, effects.finalize,
      effects.queue, effects.link, effects.status, effects.event]) expect(effect).not.toHaveBeenCalled()
  },
)

it('rejects a monthly key that lost its origin when rechecking the agreement for a sealed E73', async () => {
  const at = '2028-08-15T12:00:00Z'
  const request: Parameters<typeof resolveE73AgreementRequest>[0] = {
    ...storedMonthlyRequest('2028-07'), automation_origin: null, request_scope: 'meter_values', status: 'pending',
    authorization_document_id: null, external_reference: null, response_payload: {}, notes: null,
    requested_at: at, sent_at: null, received_at: null, failed_at: null, failure_reason: null,
    created_at: at, updated_at: at, created_by: null, updated_by: null,
  }
  await expect(resolveE73AgreementRequest(request, 'tenant-1', 'test'))
    .rejects.toThrow('utilts_e73_monthly_period_source_mismatch')
  expectNoRequestEffects()
})
