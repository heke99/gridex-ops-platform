import { beforeEach, expect, it, vi } from 'vitest'
import { resolveEdielRoute, routeDecisionPayload } from '@/lib/routes/routeDecisionEngine'
import { resolveDecisionBackedOutboundContext } from '@/lib/ediel/flows/routeDecisionContext'

// Real route engine and sender resolver, synthetic lookups and audit sinks.
// "production" exercises the guarded branch only, with no transport or live data.
const ports = vi.hoisted(() => ({
  profile: {} as Record<string, unknown>,
  supplierPatch: {} as Record<string, unknown>,
  routeScope: 'meter_values',
  agreementApp: null as string | null,
  logs: {} as Record<string, unknown>,
  dynamic: null as string | null,
  agreement: null as string | null,
  evidenceWarning: null as string | null,
  canonical: vi.fn(),
}))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: ports.canonical }))
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: async () => 'E5SE5A' }))
vi.mock('@/lib/routes/dynamicReceiverResolver', () => ({
  resolveDynamicReceiver: async () => ({
    receiverEdielId: '12003',
    receiverSubAddress: ports.dynamic,
    gridOwnerId: 'owner',
    status: 'resolved',
    receiverSource: 'selected_grid_owner',
    trace: [],
    warnings: [],
    issues: [],
  }),
}))
vi.mock('@/lib/routes/agreementReferenceResolver', () => ({
  resolveGridOwnerAgreementReference: async () => ({
    status: ports.agreement || ports.routeScope === 'metering_access' ? 'resolved' : 'not_required',
    agreementReference: ports.routeScope === 'metering_access' ? 'SYNTHETIC' : null,
    applicationReference: ports.agreementApp,
    receiverSubAddress: ports.agreement,
    evidenceWarning: ports.evidenceWarning,
    reasons: [],
  }),
}))
vi.mock('@/lib/ediel/routeProfileProductionReadiness', () => ({
  evaluateRouteProfileProductionReadiness: async () => ({ ready: true, blockers: [] }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const tenant = { company_id: 'A', environment: 'production', is_active: true }
      const fixtures: Record<string, Record<string, unknown>[]> = {
        communication_routes: [{ ...tenant, id: 'route', route_scope: ports.routeScope, grid_owner_id: 'owner' }],
        ediel_route_profiles: [{ ...tenant, ...ports.profile }],
        ediel_actor_settings: ['supplier', 'energy_service_company'].map((role) => ({
          ...tenant,
          id: role,
          actor_role: role,
          ediel_id: '12001',
          sender_subaddress_utilts: 'SENDER',
          default_application_reference: '23-DDQ-PRODAT',
          ...(role === 'supplier' ? ports.supplierPatch : {}),
          ...(role === 'energy_service_company' && ports.routeScope === 'metering_access'
            ? { ediel_id: '12009', default_application_reference: '23-DGI-PRODAT' } : {}),
        })),
      }
      let rows = fixtures[table] ?? []
      const q = {
        select: () => q,
        order: () => q,
        or: () => q,
        eq(key: string, value: unknown) {
          rows = rows.filter((row) => row[key] === value)
          return q
        },
        limit: async (cap: number) => ({ data: rows.slice(0, cap), count: rows.length }),
        maybeSingle: async () => ({ data: rows[0] ?? null }),
        insert(value: unknown) {
          ports.logs[table] = value
          return q
        },
      }
      return q
    },
  },
}))

const input = {
  environment: 'production',
  companyId: 'A',
  preferredRouteId: 'route',
  businessProcess: 'meter_values',
  messageFamily: 'UTILTS',
  messageCode: 'E73',
  payload: { requestedMessageCode: 'S02', actorRole: 'supplier' },
} as const
const e73 = {
  ...input,
  requestType: 'meter_values',
  payload: { requestedMessageCode: 'S02' },
} as const

beforeEach(() => {
  ports.dynamic = ports.agreement = ports.evidenceWarning = null
  ports.logs = {}
  ports.supplierPatch = {}
  ports.routeScope = 'meter_values'
  ports.agreementApp = null
  ports.profile = {
    id: 'profile',
    communication_route_id: 'route',
    is_enabled: true,
    transport_mode: 'smtp',
    application_reference: '23-DDQ-S02-S',
  }
  ports.canonical.mockReset().mockImplementation(async ({ applicationReference }) => ({
    routeRuntime: ports.profile,
    receiverMessageSubAddress: ports.profile.receiver_message_subaddress,
    receiverSubAddress: ports.profile.receiver_subaddress,
    subaddressRequired: ports.profile.subaddress_required === true,
    applicationReference,
    actor: { actorRole: 'supplier', actor: { id: 'supplier' }, legalActorEdielId: '12001' },
    senderEdielId: '12002',
  }))
})

it.each([
  [' E73 ', null, null, 'E73'],
  [null, ' SHARED ', null, 'SHARED'],
  [' E73 ', 'SHARED', 'LEGACY', 'E73'],
  [' ', 'SHARED', 'LEGACY', 'SHARED'],
  [null, ' ', ' LEGACY ', 'LEGACY'],
])('resolves %s / %s / %s in the route decision and both audit records', async (message, shared, legacy, expected) => {
  Object.assign(ports.profile, {
    receiver_message_subaddress: message,
    receiver_subaddress: shared,
    receiver_sub_address: legacy,
  })
  const decision = await resolveEdielRoute(input)
  expect(decision.blockingReasons).toEqual([])
  expect(decision.decisionStatus).toBe('send')
  expect(decision.receiverSubAddress).toBe(expected)
  expect(decision.payload.route_decision_evidence).toMatchObject({ receiver_subaddress_source: 'route_profile' })
  expect(routeDecisionPayload(decision).receiver_sub_address).toBe(expected)
  expect(ports.logs.route_decision_logs).toMatchObject({ receiver_sub_address: expected })
  expect(ports.logs.ediel_routing_decisions).toMatchObject({
    receiver_subaddress: expected,
    validation_status: 'passed',
  })
})

it('PROD-320: an agreement missing evidence gives a warning but the request is still sent', async () => {
  ports.agreement = 'SHARED'
  ports.evidenceWarning = 'Nätägaravtalet saknar signeringsdag eller underlag.'
  const decision = await resolveEdielRoute(input)
  expect(decision.decisionStatus).toBe('send')
  expect(decision.blockingReasons).toEqual([])
  expect(decision.warnings).toEqual([expect.objectContaining({ severity: 'warning', message: ports.evidenceWarning })])
  ports.evidenceWarning = null
  expect((await resolveEdielRoute(input)).warnings).toEqual([])
})

it('passes the message-specific address and an unlinked supplier through the E73 bridge', async () => {
  Object.assign(ports.profile, { receiver_message_subaddress: 'E73', receiver_sub_address: 'LEGACY' })
  const route = await resolveDecisionBackedOutboundContext(e73)
  expect(route).toMatchObject({
    receiverSubAddress: 'E73',
    senderEdielId: '12002',
    applicationReference: '23-DDQ-S02-S',
  })
  expect(route.routeDecision.payload.route_decision_evidence).toMatchObject({ sender_settings_id: 'supplier' })
})
it.each([
  ['DYNAMIC', 'AGREEMENT', 'dynamic_receiver', 'DYNAMIC'],
  [' ', 'AGREEMENT', 'grid_owner_agreement', 'AGREEMENT'],
])(
  'retains the selected %s / %s source and blocks conflicts with the effective profile',
  async (dynamic, agreement, source, expected) => {
    ports.dynamic = dynamic
    ports.agreement = agreement
    ports.profile.receiver_message_subaddress = 'PROFILE'
    const result = await resolveEdielRoute(input)
    expect(result.receiverSubAddress).toBe(expected)
    expect(result.payload.route_decision_evidence).toMatchObject({ receiver_subaddress_source: source })
    expect(result.decisionStatus).toBe('blocked')
    expect(result.blockingReasons).toContainEqual(
      expect.objectContaining({ code: 'route_receiver_subaddress_mismatch' }),
    )
    expect(ports.logs.ediel_routing_decisions).toMatchObject({ validation_status: 'blocked' })
  },
)
it.each([
  ['DYNAMIC', 'AGREEMENT', 'dynamic_receiver', 'dynamic'],
  [null, 'AGREEMENT', 'grid_owner_agreement', 'agreement'],
])('keeps %s / %s ahead of a matching profile', async (dynamic, agreement, source, profile) => {
  ports.dynamic = dynamic
  ports.agreement = agreement
  ports.profile.receiver_message_subaddress = profile
  const result = await resolveEdielRoute(input)
  expect(result.blockingReasons).toEqual([])
  expect(result.receiverSubAddress).toBe(dynamic ?? agreement)
  expect(result.payload.route_decision_evidence).toMatchObject({ receiver_subaddress_source: source })
})
it.each([null, 'DYNAMIC'])(
  'does not waive a required profile receiver with a sender or dynamic address %s',
  async (dynamic) => {
    ports.dynamic = dynamic
    ports.profile.subaddress_required = true
    ports.profile.metadata = { receiver_subaddress_status: 'not_required_confirmed' }
    const decision = await resolveEdielRoute(input)
    expect(decision.blockingReasons).toContainEqual(expect.objectContaining({ code: 'missing_receiver_subaddress' }))
  },
)
it('requires confirmation before accepting an optional blank receiver', async () => {
  ports.profile.receiver_message_subaddress = ' '
  expect((await resolveEdielRoute(input)).decisionStatus).toBe('blocked')
  ports.profile.metadata = { receiver_subaddress_status: 'not_required_confirmed' }
  const result = await resolveEdielRoute(input)
  expect(result.decisionStatus).toBe('send')
  expect(result.payload.route_decision_evidence).toMatchObject({ receiver_subaddress_source: 'unresolved' })
})
it('blocks E73 to E66 when both roles match and the profile has no actor link', async () => {
  Object.assign(ports.profile, { application_reference: '23-DDQ-E66-S', receiver_message_subaddress: 'E73' })
  const request = { ...e73, payload: { requestedMessageCode: 'E66' } }
  await expect(resolveDecisionBackedOutboundContext(request)).rejects.toThrow('ambiguous_sender_settings')
  expect(ports.canonical).not.toHaveBeenCalled()
  ports.profile.actor_setting_id = 'supplier'
  const linked = await resolveDecisionBackedOutboundContext(request)
  expect(linked.routeDecision.payload.route_decision_evidence).toMatchObject({ sender_settings_id: 'supplier' })
  expect(linked.applicationReference).toBe('23-DDQ-E66-S')
})

it('passes an electricity_supplier profile through the actual E73 route and agent bridge', async () => {
  ports.supplierPatch = { actor_role: 'electricity_supplier', role: 'electricity_supplier' }
  ports.profile.receiver_message_subaddress = 'E73'
  const route = await resolveDecisionBackedOutboundContext(e73)
  expect(route).toMatchObject({ senderEdielId: '12002', applicationReference: '23-DDQ-S02-S' })
  expect(route.routeDecision.payload.route_decision_evidence).toMatchObject({ sender_settings_id: 'supplier' })
})

it.each([
  { valid_to: '2000-01-01' },
  { valid_from: '2099-01-01' },
  { role: 'energy_service_company' },
  { company_id: 'other' },
  { environment: 'test' },
  { metadata: { message_family: 'PRODAT' } },
])('does not recover a rejected supplier via an explicit actor link %j', async patch => {
  ports.supplierPatch = patch
  Object.assign(ports.profile, { actor_setting_id: 'supplier', receiver_message_subaddress: 'E73' })
  const decision = await resolveEdielRoute(input)
  expect(decision.decisionStatus).toBe('blocked')
  expect(decision.payload.route_decision_evidence).toMatchObject({ sender_settings_id: null })
})

it('does not ignore a conflicting link when another sender matches DDQ', async () => {
  Object.assign(ports.profile, { actor_setting_id: 'energy_service_company', receiver_message_subaddress: 'E73' })
  const decision = await resolveEdielRoute(input)
  expect(decision.decisionStatus).toBe('blocked')
  expect(decision.payload.route_decision_evidence).toMatchObject({ sender_settings_id: null })
})

// Customer operations can reach the decision directly, with no supplied role
// or APP. The PRODAT process must select the actor before a request is queued.
function meteringRoute(messageCode: 'Z13' | 'Z18', payload: Record<string, unknown> = {}) {
  ports.routeScope = 'metering_access'
  ports.profile.receiver_message_subaddress = 'ACCESS'
  return resolveEdielRoute({ ...input, customerId: 'customer', businessProcess: 'metering_access',
    messageFamily: 'PRODAT', messageCode, payload })
}

for (const code of ['Z13', 'Z18'] as const) {
  it.each([
    [null, null, null],
    ['23-DGI-PRODAT', null, null],
    [null, '23-DGI-PRODAT', null],
    [null, null, 'energy_service_company'],
    ['23-DGI-PRODAT', '23-DGI-PRODAT', 'energy_service_company'],
  ] as const)(code + ' chooses the ESCO without payload, profile=%s agreement=%s link=%s', async (profile, agreement, link) => {
    Object.assign(ports.profile, { application_reference: profile, actor_setting_id: link })
    ports.agreementApp = agreement
    const decision = await meteringRoute(code)
    expect(decision.blockingReasons).toEqual([])
    expect(decision).toMatchObject({ decisionStatus: 'send', senderEdielId: '12009', applicationReference: '23-DGI-PRODAT' })
    expect(decision.payload.route_decision_evidence).toMatchObject({ sender_settings_id: 'energy_service_company' })
    expect(ports.logs.route_decision_logs).toMatchObject({ sender_ediel_id: '12009', application_reference: '23-DGI-PRODAT' })
  })

  it.each([
    { link: 'supplier' },
    { profile: '23-DDQ-PRODAT' },
    { agreement: '23-DDQ-PRODAT' },
    { agreement: '23-DDQ-PRODAT', payload: { applicationReference: '23-DGI-PRODAT' } },
    { profile: '23-DDQ-PRODAT', agreement: '23-DGI-PRODAT' },
    { payload: { applicationReference: '23-DDQ-PRODAT' } },
    { payload: { applicationReference: '23-DGI-PRODAT', application_reference: '23-DDQ-PRODAT' } },
    { payload: { actorRole: 'supplier' } },
    { payload: { market_role: 'electricity_supplier' } },
  ] as { link?: string; profile?: string; agreement?: string; payload?: Record<string, unknown> }[])(
    code + ' blocks contradictory profile, agreement or request %j',
    async ({ link, profile, agreement, payload }) => {
      Object.assign(ports.profile, { application_reference: profile ?? null, actor_setting_id: link ?? null })
      ports.agreementApp = agreement ?? null
      const result = await meteringRoute(code, payload)
      expect(result.decisionStatus).toBe('blocked')
      expect(result.payload.route_decision_evidence).toMatchObject({ sender_settings_id: null })
      expect(ports.logs.ediel_routing_decisions).toMatchObject({ validation_status: 'blocked' })
    },
  )
}

it.each([
  { payload: {}, status: 'send', profile: 'supplier' },
  { payload: { actorRole: 'energy_service_company' }, status: 'blocked', profile: null },
  { payload: { applicationReference: '23-DGI-PRODAT' }, status: 'blocked', profile: null },
])('keeps Z03 bound to the supplier even with payload $payload', async ({ payload, status, profile }) => {
  ports.routeScope = 'supplier_switch'
  Object.assign(ports.profile, { application_reference: '23-DDQ-PRODAT', receiver_message_subaddress: 'SWITCH' })
  const result = await resolveEdielRoute({ ...input, customerId: 'customer', businessProcess: 'supplier_switch',
    messageFamily: 'PRODAT', messageCode: 'Z03', payload })
  expect(result).toMatchObject({ decisionStatus: status, applicationReference: '23-DDQ-PRODAT' })
  expect(result.payload.route_decision_evidence).toMatchObject({ sender_settings_id: profile })
})

it.each(['sender_sub_address', 'sender_subaddress', 'own_subaddress'])('rejects an invented PRODAT sender in %s', async key => {
  Object.assign(ports.profile, { application_reference: '23-DGI-PRODAT', [key]: 'OTHER' })
  const result = await meteringRoute('Z13')
  expect(result.blockingReasons).toContainEqual(expect.objectContaining({ code: 'production_sender_subaddress_not_from_actor_settings' }))
})
