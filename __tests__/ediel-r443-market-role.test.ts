import { beforeEach, expect, it, vi } from 'vitest'
import { processActorRole } from '@/lib/ediel/core/marketRole'
import { resolveDecisionBackedOutboundContext } from '@/lib/ediel/flows/routeDecisionContext'
import { resolveSenderSettings } from '@/lib/ediel/senderSettingsResolver'
import { dataRequestLegalParties } from '@/lib/ediel/sources/dataRequestLegalParties'
import type { RouteDecisionInput } from '@/lib/routes/routeDecisionTypes'

// Synthetic tenant with two profiles and a separate transport agent. Real
// catalogue, sender-settings selection and canonical actor identity checks.
const ports = vi.hoisted(() => ({
  route: vi.fn(),
  canonical: vi.fn(),
  version: vi.fn(),
  settings: vi.fn(),
  identity: vi.fn(),
  rows: [] as Record<string, unknown>[],
  routeReference: null as string | null,
  reportedCount: undefined as number | undefined,
}))
vi.mock('@/lib/routes/routeDecisionEngine', () => ({ resolveEdielRoute: ports.route }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: ports.canonical }))
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: ports.version }))
vi.mock('@/lib/ediel/config', () => ({ getActiveEdielActorSettings: ports.settings }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', () => ({ resolveCanonicalTenantEdielIdentity: ports.identity }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      expect(table).toBe('ediel_actor_settings')
      const filters: [string, unknown][] = []
      const q = {
        select: () => q,
        order: () => q,
        eq: (key: string, value: unknown) => {
          filters.push([key, value])
          return q
        },
        limit: async (cap: number) => {
          const rows = ports.rows.filter((row) => filters.every(([k, v]) => row[k] === v))
          return { data: rows.slice(0, cap), count: ports.reportedCount ?? rows.length, error: null }
        },
      }
      return q
    },
  },
}))
import { resolveCanonicalActorContext } from '@/lib/ediel/core/actorRegistry'

const request = {
  companyId: 'tenant-A',
  environment: 'test',
  requestType: 'meter_values',
  messageFamily: 'UTILTS',
  messageCode: 'E73',
} as const
const supplier = 'supplier',
  esco = 'energy_service_company'
const actorRow = (role: string) => ({
  company_id: request.companyId,
  environment: 'test',
  is_active: true,
  actor_role: role,
  id: role,
  ediel_id: '12001',
})
const identity = {
  companyId: request.companyId,
  environment: 'test',
  legalEdielId: '12001',
  transportEdielId: '12002',
  roleCodes: ['electricity_supplier', esco],
  representedByTransportAgent: true,
}
const decision = (applicationReference: string, role: string) => ({
  decisionStatus: 'ready',
  communicationRouteId: 'route-1',
  blockingReasons: [],
  senderEdielId: '12001',
  receiverEdielId: '12003',
  applicationReference,
  payload: { route_decision_evidence: { sender_settings_id: role, sender_ediel_id_source: 'actor_settings' } },
})
beforeEach(() => {
  vi.resetAllMocks()
  ports.routeReference = null
  ports.reportedCount = undefined
  ports.rows = [
    actorRow(supplier),
    actorRow(esco),
    { ...actorRow(esco), company_id: 'tenant-B' },
    { ...actorRow(supplier), environment: 'production' },
  ]
  ports.identity.mockResolvedValue(identity)
  ports.settings.mockImplementation(async (env, company, role) =>
    ports.rows.find((r) => r.environment === env && r.company_id === company && r.actor_role === role),
  )
  ports.route.mockImplementation(async (input: RouteDecisionInput) => {
    const { companyId, environment, messageFamily, messageCode, payload } = input
    const chosen = await resolveSenderSettings({
      companyId,
      environment,
      messageFamily,
      messageCode,
      actorRole: payload?.actorRole as string,
      applicationReference: payload?.applicationReference as string,
    })
    if (chosen.status !== 'resolved') throw new Error(chosen.status)
    return decision(ports.routeReference ?? (payload?.applicationReference as string), chosen.setting.id)
  })
  ports.canonical.mockImplementation(async (input) => {
    const actor = await resolveCanonicalActorContext(
      input.environment,
      input.companyId,
      processActorRole(input.applicationReference),
    )
    return {
      ...input,
      actor,
      senderEdielId: actor.senderEdielId,
      senderSubAddress: actor.senderSubAddress,
      routeRuntime: { application_reference: input.applicationReference },
    }
  })
  ports.version.mockResolvedValue('E5SE5A')
})

it('binds only listed DDQ/DGI field 311 values and keeps legacy family references', () => {
  for (const value of [
    '23-DDQ-E66-S',
    '23-DDQ-E66-T',
    '23-DDQ-E31-S',
    '23-DDQ-E31-T',
    '23-DDQ-S02-S',
    '23-DDQ-S03-S',
    '23-DDQ-S05-S',
    '23-DDQ-S07-S',
    '23-DDQ-S07-T',
    '23-DDQ-PRODAT',
    '23-DDQ-UTILTS',
  ])
    expect(processActorRole(value), value).toBe(supplier)
  for (const value of ['23-DGI-E66-T', ' 23-dgi-e66-s ', '23-DGI-PRODAT', '23-DGI-UTILTS'])
    expect(processActorRole(value), value).toBe(esco)
  for (const value of [
    '23-DGI-S02-S',
    '23-DDQ-S02-T',
    '23-DDQ-E66',
    '23-DDQ-UNKNOWN',
    '23-DDQ-E73-T',
    '23-DDQ-E66-T-extra',
    '23-DEC-E66-S',
    '23-DGI-E66-X',
    '23-DDQ-S05-OTHER',
    null,
  ])
    expect(processActorRole(value), String(value)).toBeNull()
})

it.each([
  ['23-DDQ-E66-S', supplier],
  ['23-DGI-E66-T', esco],
])('passes %s through both selection stages and preserves the agent', async (ref, role) => {
  const payload = Object.freeze({
    requested_message_code: 'E66',
    application_reference: ref,
    requestScope: 'meter_values',
  })
  const route = await resolveDecisionBackedOutboundContext({ ...request, payload })
  expect(ports.route).toHaveBeenCalledWith(
    expect.objectContaining({
      companyId: request.companyId,
      environment: 'test',
      payload: expect.objectContaining({ actorRole: role, applicationReference: ref, requestScope: 'meter_values' }),
    }),
  )
  expect(ports.settings).toHaveBeenCalledWith('test', request.companyId, role)
  expect(route).toMatchObject({
    applicationReference: ref,
    senderEdielId: '12002',
    actor: { actorRole: role, legalActorEdielId: '12001' },
  })
  expect(
    dataRequestLegalParties({ companyId: request.companyId, environment: 'test', route, networkEdielId: '12003' }),
  ).toEqual({ legalSupplier: '12001', legalNetwork: '12003' })
  expect(ports.version).toHaveBeenCalledTimes(1)
})
it('uses the single S02 catalogue entry for E73 without a supplied reference', async () => {
  const route = await resolveDecisionBackedOutboundContext({ ...request, payload: { requestedMessageCode: 'S02' } })
  expect(route).toMatchObject({ applicationReference: '23-DDQ-S02-S', actor: { actorRole: supplier } })
})
it('uses the exact configured E66 reference for the second stage without guessing from resolution', async () => {
  ports.route.mockResolvedValueOnce(decision('23-DGI-E66-T', esco))
  const route = await resolveDecisionBackedOutboundContext({
    ...request,
    payload: { requestedMessageCode: 'E66', resolution: 'monthly' },
  })
  expect(ports.route.mock.calls[0][0].payload.applicationReference).toBeUndefined()
  expect(route).toMatchObject({ applicationReference: '23-DGI-E66-T', actor: { actorRole: esco } })
})
it.each([
  { actorRole: supplier },
  { market_role: 'electricity_supplier' },
  { application_reference: '23-DDQ-E66-S' },
  { requested_message_code: 'S02' },
  { applicationReference: '23-DGI-S02-S' },
])('blocks conflicting declarations before actor lookup %j', async (extra) => {
  await expect(
    resolveDecisionBackedOutboundContext({
      ...request,
      payload: { requestedMessageCode: 'E66', applicationReference: '23-DGI-E66-S', ...extra },
    }),
  ).rejects.toThrow()
  expect(ports.route).not.toHaveBeenCalled()
  expect(ports.canonical).not.toHaveBeenCalled()
})
it('does not let a caller override the configured route profile', async () => {
  ports.canonical.mockResolvedValueOnce({
    applicationReference: '23-DDQ-E66-T',
    routeRuntime: { application_reference: '23-DGI-E66-S' },
  })
  await expect(
    resolveDecisionBackedOutboundContext({
      ...request,
      payload: { requestedMessageCode: 'E66', applicationReference: '23-DDQ-E66-T' },
    }),
  ).rejects.toThrow(/canonical_application_reference_mismatch/)
  expect(ports.version).not.toHaveBeenCalled()
})
it('keeps blocking disagreement with the route decision', async () => {
  ports.route.mockResolvedValueOnce(decision('23-DDQ-E66-S', supplier))
  await expect(
    resolveDecisionBackedOutboundContext({ ...request, payload: { applicationReference: '23-DGI-E66-S' } }),
  ).rejects.toThrow(/canonical_application_reference_mismatch/)
  expect(ports.version).not.toHaveBeenCalled()
})
it('does not let a linked supplier profile authorize a DGI transaction', async () => {
  ports.route.mockResolvedValueOnce(decision('23-DGI-E66-S', supplier))
  await expect(
    resolveDecisionBackedOutboundContext({ ...request, payload: { applicationReference: '23-DGI-E66-S' } }),
  ).rejects.toThrow(/actor_setting/)
})
it('requires a verified tenant role even when a matching profile exists', async () => {
  ports.identity.mockResolvedValueOnce({ ...identity, roleCodes: ['electricity_supplier'] })
  await expect(
    resolveDecisionBackedOutboundContext({ ...request, payload: { applicationReference: '23-DGI-E66-S' } }),
  ).rejects.toThrow(/canonical_actor_market_role_missing:energy_service_company/)
})
it('stays blocked for two profiles when E73 requests E66 without an exact role or route link', async () => {
  await expect(
    resolveDecisionBackedOutboundContext({
      ...request,
      payload: { requestedMessageCode: 'E66', resolution: 'quarter_hour' },
    }),
  ).rejects.toThrow('ambiguous')
  expect(ports.canonical).not.toHaveBeenCalled()
  expect(ports.version).not.toHaveBeenCalled()
})
it('refuses a sender setting belonging to another legal identity', async () => {
  ports.route.mockResolvedValueOnce({ ...decision('23-DGI-E66-T', esco), senderEdielId: '12002' })
  await expect(
    resolveDecisionBackedOutboundContext({ ...request, payload: { applicationReference: '23-DGI-E66-T' } }),
  ).rejects.toThrow(/sender_identity_mismatch/)
  expect(ports.version).not.toHaveBeenCalled()
})
it('never accepts an actor default as the only support for selecting E66 S or T', async () => {
  ports.route.mockResolvedValueOnce(decision('', supplier))
  const actor = { actorRole: supplier, actor: { id: supplier }, legalActorEdielId: '12001' }
  ports.canonical.mockResolvedValueOnce({
    applicationReference: '23-DDQ-E66-S',
    actor,
    routeRuntime: { application_reference: null },
  })
  await expect(
    resolveDecisionBackedOutboundContext({ ...request, payload: { requestedMessageCode: 'E66' } }),
  ).rejects.toThrow(/utilts_application_reference_explicit_value_required/)
})
it('preserves an existing production decision block', async () => {
  ports.route.mockResolvedValueOnce({
    ...decision('23-DDQ-S02-S', supplier),
    decisionStatus: 'blocked',
    blockingReasons: [{ code: 'production_send_locked', message: 'locked' }],
  })
  await expect(
    resolveDecisionBackedOutboundContext({
      ...request,
      environment: 'production',
      payload: { requestedMessageCode: 'S02' },
    }),
  ).rejects.toThrow(/production_send_locked/)
  expect(ports.canonical).not.toHaveBeenCalled()
})
it('retains the PRODAT role and does not allow conflicting profile declarations', async () => {
  const input = { ...request, requestType: 'supplier_switch' as const, messageFamily: 'PRODAT', messageCode: 'Z03' }
  const route = await resolveDecisionBackedOutboundContext(input)
  expect(route).toMatchObject({
    applicationReference: '23-DDQ-PRODAT',
    actor: { actorRole: supplier },
    senderEdielId: '12002',
  })
  await expect(
    resolveDecisionBackedOutboundContext({ ...input, payload: { applicationReference: '23-DGI-PRODAT' } }),
  ).rejects.toThrow(/canonical_application_reference_mismatch:payload/)
})
it('does not borrow a PRODAT-only subaddress for UTILTS', async () => {
  ports.rows[0].sender_subaddress_prodat = 'PRODAT-ONLY'
  const route = await resolveDecisionBackedOutboundContext({ ...request, payload: { requestedMessageCode: 'S02' } })
  expect(route.actor.senderSubAddress).toBe('PRODAT-ONLY')
  expect(route.senderSubAddress).toBeNull()
})
it('keeps the explicit UTILTS sender subaddress when both are configured', async () => {
  ports.rows[0].sender_subaddress_prodat = 'PRODAT-ONLY'
  ports.rows[0].sender_subaddress_utilts = 'UTILTS-ONLY'
  ports.route.mockResolvedValueOnce({ ...decision('23-DDQ-E66-S', supplier), senderSubAddress: 'UTILTS-ONLY' })
  const route = await resolveDecisionBackedOutboundContext({
    ...request,
    payload: { applicationReference: '23-DDQ-E66-S' },
  })
  expect(route.senderSubAddress).toBe('UTILTS-ONLY')
})
it('blocks if dropping an unrelated PRODAT subaddress leaves a required route without any subaddress', async () => {
  const actor = {
    actorRole: supplier,
    actor: { id: supplier, sender_subaddress_prodat: 'P' },
    legalActorEdielId: '12001',
  }
  ports.canonical.mockResolvedValueOnce({
    applicationReference: '23-DDQ-E66-S',
    actor,
    routeRuntime: { application_reference: '23-DDQ-E66-S' },
    subaddressRequired: true,
    senderSubAddress: 'P',
    receiverMessageSubAddress: null,
  })
  await expect(
    resolveDecisionBackedOutboundContext({ ...request, payload: { applicationReference: '23-DDQ-E66-S' } }),
  ).rejects.toThrow(/subadress/)
})

const s02 = { ...request, payload: { requestedMessageCode: 'S02' } }
it('uses a supplier with a PRODAT default for a configured E73 to S02 route without a linked setting', async () => {
  ports.rows[0].default_application_reference = '23-DDQ-PRODAT'
  ports.routeReference = '23-DDQ-S02-S'
  const result = await resolveDecisionBackedOutboundContext(s02)
  expect(ports.route.mock.calls[0][0].payload).toEqual({ requestedMessageCode: 'S02', actorRole: supplier })
  expect(ports.canonical).toHaveBeenCalledWith(
    expect.objectContaining({ applicationReference: '23-DDQ-S02-S', preferredRouteId: 'route-1' }),
  )
  expect(result).toMatchObject({
    applicationReference: '23-DDQ-S02-S',
    actor: { actorRole: supplier, legalActorEdielId: '12001', defaultApplicationReference: '23-DDQ-PRODAT' },
    senderEdielId: '12002',
  })
})
it('passes an explicit reference through the sender resolver even for a single S02 catalogue entry', async () => {
  ports.rows[0].application_reference = '23-DDQ-E66-S'
  await expect(
    resolveDecisionBackedOutboundContext({
      ...s02,
      payload: { ...s02.payload, applicationReference: '23-DDQ-S02-S' },
    }),
  ).rejects.toThrow('missing')
  expect(ports.canonical).not.toHaveBeenCalled()
})
it.each([{ application_reference: '23-DDQ-E66-S' }, { metadata: { application_reference: '23-DDQ-E66-S' } }])(
  'does not ignore an explicit sender restriction when deriving the S02 reference %j',
  async (restriction) => {
    Object.assign(ports.rows[0], restriction)
    ports.routeReference = '23-DDQ-S02-S'
    await expect(resolveDecisionBackedOutboundContext(s02)).rejects.toThrow(
      /canonical_application_reference_mismatch:actor/,
    )
    expect(ports.version).not.toHaveBeenCalled()
  },
)
it('rejects a decision that disagrees with the derived S02 reference', async () => {
  ports.rows[0].default_application_reference = '23-DDQ-PRODAT'
  ports.routeReference = '23-DDQ-E66-S'
  await expect(resolveDecisionBackedOutboundContext(s02)).rejects.toThrow(
    /canonical_application_reference_mismatch:route_decision/,
  )
  expect(ports.canonical).not.toHaveBeenCalled()
})

function receiverProfile(message: string | null, general: string | null, required: boolean, selected: string | null) {
  ports.route.mockResolvedValueOnce({
    ...decision('23-DDQ-S02-S', supplier),
    senderSubAddress: 'SENDER',
    receiverSubAddress: selected,
  })
  ports.canonical.mockResolvedValueOnce({
    applicationReference: '23-DDQ-S02-S',
    actor: { actorRole: supplier, actor: { id: supplier }, legalActorEdielId: '12001' },
    senderSubAddress: 'SENDER',
    routeRuntime: {
      application_reference: '23-DDQ-S02-S',
      receiver_message_subaddress: message,
      receiver_subaddress: general,
      subaddress_required: required,
    },
    receiverMessageSubAddress: message ?? general,
    receiverSubAddress: general,
    subaddressRequired: required,
  })
}
it.each([
  ['E73-BOX', 'GENERAL', null, 'E73-BOX'],
  ['E73-BOX', 'GENERAL', 'e73-box', 'E73-BOX'],
  [null, 'GENERAL', null, 'GENERAL'],
])(
  'returns the effective E73 receiver to the builder for %s / %s / %s',
  async (message, general, selected, expected) => {
    receiverProfile(message, general, true, selected)
    expect((await resolveDecisionBackedOutboundContext(s02)).receiverSubAddress).toBe(expected)
  },
)
it('blocks a conflicting E73 decision even if it matches the generic address', async () => {
  receiverProfile('E73-BOX', 'GENERAL', false, 'GENERAL')
  await expect(resolveDecisionBackedOutboundContext(s02)).rejects.toThrow(/receiver_subaddress_mismatch/)
})
it.each([null, 'DECISION-ONLY'])(
  'requires the configured receiver even with a sender and decision %s',
  async (selected) => {
    receiverProfile(null, null, true, selected)
    await expect(resolveDecisionBackedOutboundContext(s02)).rejects.toThrow(/subadress/)
  },
)

it.each([
  ['supplier', 'electricity_supplier'],
  ['electricity_supplier', 'supplier'],
])('allows only equivalent stored supplier names %s / %s', async (actor_role, role) => {
  ports.rows = [{ ...actorRow(actor_role), role }]
  await expect(resolveSenderSettings({ ...request, actorRole: supplier, marketRole: 'electricity_supplier' }))
    .resolves.toMatchObject({ status: 'resolved', setting: { id: actor_role } })
})

it.each([
  { role: esco },
  { actor_role: esco, role: supplier },
  { actor_role: esco, market_roles: [esco, supplier] },
  { actor_role: esco, metadata: { actor_role: supplier } },
  { actor_role: null, role: supplier },
  { actor_role: 'DDQ', role: supplier },
  { valid_from: '2099-01-01' },
  { valid_to: '2000-01-01' },
  { company_id: 'tenant-B' },
])('does not allow a sender profile outside current DDQ scope %j', async patch => {
  ports.rows = [{ ...actorRow(supplier), ...patch }]
  await expect(resolveSenderSettings({ ...request, actorRole: supplier }))
    .resolves.toMatchObject({ status: 'missing', setting: null })
})

it('rejects conflicting requested roles, including the application reference', async () => {
  for (const extra of [{ marketRole: esco }, { applicationReference: '23-DGI-E66-T' }]) {
    await expect(resolveSenderSettings({ ...request, actorRole: supplier, ...extra }))
      .resolves.toMatchObject({ status: 'missing', setting: null })
  }
})

it('keeps test and production sender settings distinct', async () => {
  ports.rows = [{ ...actorRow(supplier), environment: 'production' }]
  await expect(resolveSenderSettings({ ...request, actorRole: supplier }))
    .resolves.toMatchObject({ status: 'environment_mismatch', setting: null })
})

it('never selects a sender from a truncated result', async () => {
  ports.reportedCount = 8
  await expect(resolveSenderSettings({ ...request, actorRole: supplier }))
    .rejects.toThrow('incomplete_tenant_ediel_actor_settings')
})

it('finds an equally eligible supplier beyond the legacy 50-row cutoff', async () => {
  ports.rows = [actorRow(supplier), ...Array.from({ length: 49 }, (_, i) => ({ ...actorRow(esco), id: String(i) })),
    actorRow('electricity_supplier')]
  await expect(resolveSenderSettings({ ...request, actorRole: supplier }))
    .resolves.toMatchObject({ status: 'ambiguous', setting: null })
})

it('uses the same persisted supplier ID for route selection and canonical actor resolution', async () => {
  const { getActiveEdielActorSettings } = await vi.importActual<typeof import('@/lib/ediel/config')>('@/lib/ediel/config')
  ports.settings.mockImplementation(getActiveEdielActorSettings)
  ports.rows[0] = { ...actorRow('electricity_supplier'), role: 'supplier', id: 'persisted-profile' }
  const route = await resolveDecisionBackedOutboundContext({
    ...request, payload: { requestedMessageCode: 'E66', applicationReference: '23-DDQ-E66-S' },
  })
  expect(route.routeDecision.payload.route_decision_evidence).toMatchObject({ sender_settings_id: 'persisted-profile' })
  expect(route.actor).toMatchObject({
    actorRole: supplier, actor: { id: 'persisted-profile' }, legalActorEdielId: '12001', transportActorEdielId: '12002',
  })
})

it.each([
  ['Z01', supplier], ['Z03', supplier], ['Z13', esco], ['Z18', esco],
])('selects the canonical sender directly for PRODAT %s with no role or APP', async (messageCode, expected) => {
  await expect(resolveSenderSettings({ ...request, messageCode, messageFamily: 'PRODAT' }))
    .resolves.toMatchObject({ status: 'resolved', setting: { id: expected } })
})

it.each([
  ['Z03', esco, '23-DGI-PRODAT'],
  ['Z13', supplier, '23-DDQ-PRODAT'],
  ['Z18', supplier, '23-DDQ-PRODAT'],
])('cannot override the direct %s sender through actor role and APP', async (messageCode, actorRole, applicationReference) => {
  await expect(resolveSenderSettings({ ...request, messageCode, messageFamily: 'PRODAT', actorRole, applicationReference }))
    .resolves.toMatchObject({ status: 'missing', setting: null })
})
