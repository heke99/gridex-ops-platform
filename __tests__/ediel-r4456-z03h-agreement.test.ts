// r4456: AV05
// Z03 med Z25 (H) sänds bara när överenskommelsen med just det nätföretaget gäller. Den prövas när bytet
// förbereds, när meddelandet köas och en gång till omedelbart före sändning. Databasens egen prövning av
// bolag, miljö, nätföretag, nätområde, tid och granskare finns i ediel-r4456-z03h-agreement-sql.test.ts.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const id = (n: number) => `16200000-0000-4000-8000-${String(n).padStart(12, '0')}`
type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ rpc: vi.fn(), row: vi.fn(), contract: vi.fn(), order: [] as string[], render: vi.fn(), intent: vi.fn(),
  message: vi.fn(), created: vi.fn(), finalize: vi.fn(), switch: {} as Record<string, unknown>, environment: 'production' as 'test' | 'production', version: '26.A:r3' }))
vi.mock('@/lib/legal/authorizationChain', () => ({ resolveAuthorizationDocumentIdForPowerOfAttorney: async () => id(12) }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: (table: string) => {
  const filters: Row = {}
  const q = { update: () => q, select: () => q, eq: (key: string, value: unknown) => { filters[key] = value; return q },
    maybeSingle: () => (table === 'customer_contracts' ? io.contract : io.row)(filters) }
  return q
} } }))
vi.mock('@/lib/cis/db', () => ({
  findOpenOutboundBySource: async () => null, repairOutboundRequestCommunicationRoute: vi.fn(), updateOutboundRequestStatus: vi.fn(),
  createOutboundRequest: async () => { io.order.push('utskick'); return { id: id(50) } }, cancelSupplierSwitchOutboundAttemptsForReplacement: vi.fn(),
}))
vi.mock('@/lib/cis/db-shared', () => ({ getCustomerExportContext: async () => ({}) }))
vi.mock('@/lib/ediel/production/contractRequestedMethodSource', () => ({ readContractRequestedMethodSource: async () => basis() }))
vi.mock('@/lib/ediel/production/brpFieldSource', () => ({ prepareQualifiedBrpSource: async () => ({ status: 'authorized' }) }))
vi.mock('@/lib/ediel/core/kernel', () => ({ finalizeCanonicalOutboundDraft: io.finalize, resolveCanonicalOutboundContext: vi.fn() }))
vi.mock('@/lib/ediel/outbox/createOutboxItem', () => ({ createOutboxItem: vi.fn() }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.message, linkEdielMessage: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/masterdata/db', () => ({
  getGridOwnerById: async () => ({ id: id(55), company_id: id(1), ediel_id: '54321', platform_market_actor_id: 'network', environment: io.environment, is_active: true, lifecycle_status: 'active' }),
  getCustomerSiteById: async () => ({ id: id(3), company_id: id(1), customer_id: id(2), grid_owner_id: id(55) }),
  getMeteringPointById: async () => ({ id: id(5), company_id: id(1), customer_id: id(2), site_id: id(3), grid_owner_id: id(55), grid_area_code: 'TES',
    ediel_metering_point_id: '735999888000000017', meter_point_id: '735999888000000017' }),
}))
vi.mock('@/lib/operations/db', () => ({ createSupplierSwitchEvent: vi.fn(), getSupplierSwitchRequestById: async () => io.switch }))
vi.mock('@/lib/ediel/prodat', () => ({ buildProdatZ03FromSwitch: io.render,
  allocateProdatSwitchWireReferences: () => ({ interchangeReference: 'I', messageReference: '1', transactionReference: 'T', documentReference: 'D' }) }))
vi.mock('@/lib/ediel/flows/prodatSwitchCancellation', () => ({ prepareAndQueueSwitchCancellation: vi.fn() }))
vi.mock('@/lib/ediel/flows/switchEnvironment', () => ({ resolveSwitchRuntimeEnvironment: async () => io.environment }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ getEdielMessageIntentById: io.intent, evaluateIntentValidation: () => ({ ok: true }), updateIntentLifecycle: vi.fn(),
  createEdielMessageIntent: async (input: Row) => { io.order.push('avsikt'); io.created(input); return Object.assign(await io.intent(), { payload: input.payload, validationStatus: 'validated' }) } }))
vi.mock('@/lib/ediel/core/productionGuards', () => ({ isEdielPortalParty: () => false }))
// Transportadressen i UNB är ett ombud, inte det nätföretag som överenskommelsen gäller.
vi.mock('@/lib/ediel/flows/routeDecisionContext', () => ({ resolveDecisionBackedOutboundContext: async () => ({ companyId: id(1), environment: io.environment, senderEdielId: '40001', receiverEdielId: '21660',
  applicationReference: '23-DDQ-PRODAT', route: { id: id(11) }, routeDecision: { edielRouteProfileId: id(10) } }) }))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry', () => ({ resolveCanonicalRulePack: async () => ({ originalVersion: io.version, unhAssociationCode: 'E2SE6A',
  fieldMatrixVersion: '26.A', rulePackId: id(20), messageProfileId: id(21), profileKey: 'key' }) }))
vi.mock('@/lib/actor-registry/registryMarketSource', () => ({ requireRegistryDispatchSource: async () => ({ companyId: id(1), communicationRouteId: id(11), routeProfileId: id(10), market: 'EL',
  actorId: 'network', legalEdielId: '54321', selectedApplicationReference: '23-DDQ-PRODAT', countryCode: 'SE',
  wire: { family: 'PRODAT', environment: 'production', actorId: 'network', partyId: '54321', interchangePartyId: '21660', subaddress: null } }) }))

import { prepareAndQueueEdielZ03 } from '@/lib/ediel/flows/prodatSwitch'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { bilateralSourceVersionApplies } from '@/lib/ediel/production/bilateralProdatSwitchPreparation'
import { z03StartAuthority } from '@/lib/ediel/production/z03StartAuthority'
import type { EdielMessageRow } from '@/lib/ediel/types'

const wire = (reason = 'Z25', code = 'Z03') => `UNB+UNOC:3+40001:ZZ+21660:ZZ+261224:1000+I++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+${code}+D'NAD+DO+54321:160:SVK+++++++SE'LIN+1'DTM+92:202702010000:203'CCI++Z13'CAV+${reason}'UNT+8+1'UNZ+1+I'`
const scope = () => ({ companyId: id(1), actorUserId: id(9), environment: io.environment, switchId: id(4) })
const facts = { contractId: id(6), customerId: id(2), siteId: id(3), pointId: id(5), requestedStartDate: '2027-02-01' }
const basis = () => ({ companyId: id(1), environment: io.environment, contractId: id(6), customerId: id(2), siteId: id(3), status: 'authorized', declarationId: id(22), meteringPointId: id(5), pointId: '735999888000000017', identityAgency: '9',
  legalActorId: id(23), legalSenderId: '12345', legalReceiverId: '54321', requestedMethod: 'Z03', gridArea: 'TES', protectedContractHash: 'a'.repeat(64) })
const agreement = (changes: Row = {}) => ({ ...scope(), ...facts, version: 1, owner: 'immutable-bilateral-prodat-switch-preparation-v1', objectId: '735999888000000017',
  contractHash: 'a'.repeat(64), senderEdielId: '12345', receiverEdielId: '54321', gridAreaCode: 'TES', profileVersionId: id(19), rulePackId: id(20), messageProfileId: id(21),
  sourceVersion: io.version, sourceHash: 'b'.repeat(64), sourceGrammarHash: 'c'.repeat(64), ...changes })
const saved = () => ({ id: id(91), company_id: id(1), environment: io.environment, intent_id: id(90), outbound_request_id: id(50), status: 'draft', raw_payload: wire(),
  immutable_payload_hash: createHash('sha256').update(wire()).digest('hex'), immutable_rendered_at: '2026-12-24T00:00:00Z' })

let current: unknown[]
const prepare = (changes: Row = {}) => prepareAndQueueEdielZ03({ actorUserId: id(9), switchRequestId: id(4), ...changes })
const queued = () => io.rpc.mock.calls.filter(([name]) => ['ediel_bind_switch_original_v1', 'gridex_enqueue_normal_supplier_switch_v1'].includes(name)).length

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(io, { order: [], environment: 'production', version: '26.A:r3' })
  io.switch = { id: id(4), company_id: id(1), customer_id: id(2), site_id: id(3), customer_site_id: null, metering_point_id: id(5), grid_owner_id: id(55), contract_id: null,
    customer_contract_id: id(6), authorization_document_id: id(12), requested_start_date: '2027-02-01', request_type: 'switch', prodat_variant: 'H', prodat_reason: 'Z25' }
  io.contract.mockImplementation(async () => ({ error: null, data: { id: id(6), company_id: id(1), customer_id: id(2), site_id: id(3), metering_point_id: id(5), status: 'signed',
    requested_start_mode: 'specific_date', requested_start_date: '2027-02-01' } }))
  current = []
  io.rpc.mockImplementation(async (name: string) => {
    if (io.environment === 'production' && (name === 'gridex_z03_automation_contract_v1' ||
        name === 'gridex_first_z03_allowed_v1' || name === 'gridex_register_z03_origin_v1')) {
      return { status: 200, data: true, error: null }
    }
    if (name === 'ediel_ensure_signed_contract_sources_v1' && io.switch.prodat_variant === 'L') {
      return { status: 200, error: null, data: {
        status: 'ready', companyId: id(1), contractId: id(6), customerId: id(2), siteId: id(3),
        meteringPointId: id(5), actorUserId: id(9), environment: io.environment, at: '2027-01-31T23:00:00Z',
      } }
    }
    if (name === 'gridex_assert_supplier_switch_ready') return { data: { ok: true, power_of_attorney_id: id(24) }, error: null }
    if (name === 'ediel_replace_unsent_switch_z03_v1') return { data: { status: 'none' }, error: null }
    // En sträng är databasens eget fel, null att ingen överenskommelse gäller.
    if (name === 'ediel_qualify_bilateral_prodat_switch_preparation_v1') return { data: current.length ? current.shift() : agreement(), error: null }
    if (name === 'ediel_bind_switch_original_v1') return { data: { status: 'bound', messageId: id(91) }, error: null }
    if (name === 'gridex_enqueue_normal_supplier_switch_v1') return { data: { status: 'queued', messageId: id(91), outboxId: id(12), authorizesProviderEntry: false, deliveryProven: false }, error: null }
    throw Error('oväntat anrop: ' + name)
  })
  io.render.mockImplementation(async () => ({ messageFamily: 'PRODAT', messageCode: 'Z03', messageVersion: 'E2SE6A', rawPayload: wire() }))
  io.finalize.mockImplementation(async () => { io.order.push('meddelande'); return saved() })
  io.message.mockImplementation(async () => ({ ...saved(), status: 'queued' }))
  io.intent.mockImplementation(async () => ({ id: id(90), companyId: id(1), environment: io.environment, messageFamily: 'PRODAT', messageCode: 'Z03', validationStatus: 'validated', customerId: id(2), customerSiteId: id(3),
    operationId: id(4), supplierSwitchRequestId: id(4), communicationRouteId: id(11), routeProfileId: id(10), senderEdielId: '40001', receiverEdielId: '21660', applicationReference: '23-DDQ-PRODAT',
    interchangeReference: 'I', messageReference: '1', transactionReference: 'T', payload: { documentReference: 'D', transactionSubtype: 'H', reasonForTransaction: 'Z25' } }))
})

describe('förberedelse och köläggning', () => {
  it.each(['test', 'production'] as const)('köas i %s när överenskommelsen gäller, och prövas igen före köläggning', async environment => {
    io.environment = environment
    await expect(prepare()).resolves.toMatchObject({ id: id(91) })
    const checks = io.rpc.mock.calls.filter(([name]) => name === 'ediel_qualify_bilateral_prodat_switch_preparation_v1')
    expect(checks.length).toBeGreaterThanOrEqual(2)
    for (const [, args] of checks) expect(args).toEqual({ p_company_id: id(1), p_switch_id: id(4), p_actor_user_id: id(9), p_environment: environment })
    const contract = { p_company_id: id(1), p_contract_id: id(6) }
    const gates = io.rpc.mock.calls.filter(([name]) => [
      'gridex_z03_automation_contract_v1', 'gridex_first_z03_allowed_v1', 'gridex_register_z03_origin_v1',
    ].includes(name))
    expect(gates).toEqual(environment === 'production' ? [
      ['gridex_z03_automation_contract_v1', contract],
      ['gridex_first_z03_allowed_v1', { ...contract, p_message_id: null }],
      ['gridex_first_z03_allowed_v1', { ...contract, p_message_id: null }],
      ['gridex_register_z03_origin_v1', {
        ...contract, p_switch_id: id(4), p_intent_id: id(90), p_actor_user_id: id(9), p_manual: false,
      }],
    ] : [])
    expect(io.order).toEqual(['utskick', 'avsikt', 'meddelande'])
    expect(queued()).toBe(2)
  })

  it.each([
    { status: 200, data: false, reason: 'z03_automation_paused' },
    { status: 500, data: true, reason: 'z03_automation_unverified' },
  ])('stoppar Z03H före förberedelse vid $reason', async ({ status, data, reason }) => {
    io.rpc.mockResolvedValueOnce({ status, data, error: null })
    await expect(prepare()).rejects.toThrow(reason)
    expect(io.rpc.mock.calls).toEqual([['gridex_z03_automation_contract_v1', { p_company_id: id(1), p_contract_id: id(6) }]])
    expect(io.order).toEqual([])
    expect(io.render).not.toHaveBeenCalled()
    expect(queued()).toBe(0)
  })

  it.each([1, 2])('köar inte Z03H när ägarens godkännande saknas vid kontroll %i', async blockedAt => {
    const standard = io.rpc.getMockImplementation()!
    let checks = 0
    io.rpc.mockImplementation((name: string) => name === 'gridex_first_z03_allowed_v1' && ++checks === blockedAt
      ? { status: 200, data: false, error: null } : standard(name))
    await expect(prepare()).rejects.toThrow('Ägaren måste godkänna bolagets första anmälan')
    expect(checks).toBe(blockedAt)
    // Den andra kontrollen sker efter upplägg av utskicksärendet, före avsikt och meddelande.
    expect(io.order).toEqual(blockedAt === 1 ? [] : ['utskick'])
    expect(io.created).not.toHaveBeenCalled()
    expect(io.finalize).not.toHaveBeenCalled()
    expect(queued()).toBe(0)
  })

  it.each([false, true])('utan gällande överenskommelse skapas inget, omskapa=%s', async forceRegenerate => {
    for (let attempt = 0; attempt < 2; attempt++) {
      current = [null]
      await expect(prepare({ forceRegenerate })).rejects.toThrow(/AV05.*Z03H är avstängt: inget godkänt avtal med nätföretaget/)
    }
    expect(io.order).toEqual([])
    expect(queued()).toBe(0)
    expect(io.render).not.toHaveBeenCalled()
  })

  it('ersättningsavsikten anger det egna originalet och binds bara genom köbytet', async () => {
    const standard = io.rpc.getMockImplementation()!
    io.rpc.mockImplementation((name: string, args: Row) => name === 'ediel_replace_unsent_switch_z03_v1'
      ? { data: args.p_message_id ? { status: 'queued', messageId: id(91), outboxId: id(12), authorizesProviderEntry: false, deliveryProven: false }
        : { status: 'released', replacesMessageId: id(89) }, error: null } : standard(name))
    io.finalize.mockResolvedValueOnce({ ...saved(), outbound_request_id: null })
    await expect(prepare({ forceRegenerate: true })).resolves.toMatchObject({ id: id(91), status: 'queued' })
    expect(io.created).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({
      transactionSubtype: 'H', reasonForTransaction: 'Z25', forceRegenerate: true, replacesMessageId: id(89),
    }) }))
    expect(io.rpc).toHaveBeenCalledWith('ediel_replace_unsent_switch_z03_v1', expect.objectContaining({
      p_message_id: id(91), p_replaces_message_id: id(89), p_company_id: id(1), p_switch_id: id(4), p_outbound_request: { id: id(50) },
    }))
    expect(queued()).toBe(0)
  })
  it('ett stopp för ersättningen förklaras utan att originalet tas bort', async () => {
    const standard = io.rpc.getMockImplementation()!
    io.rpc.mockImplementation((name: string) => name === 'ediel_replace_unsent_switch_z03_v1'
      ? { data: { status: 'released', replacesMessageId: id(89) }, error: null } : standard(name))
    io.finalize.mockRejectedValueOnce(new Error('bilateral_prodat_outbound_current_profile_required'))
    await expect(prepare({ forceRegenerate: true })).rejects.toThrow(/Anmälan.*osänt.*bolag.*mätpunkt.*avtal/)
    expect(queued()).toBe(0)
    expect(io.rpc.mock.calls.filter(([name]) => name === 'ediel_replace_unsent_switch_z03_v1')).toHaveLength(1)
  })
  it('ett ändrat avtal förklaras också före utkastet', async () => {
    current = [agreement({ contractHash: 'f'.repeat(64) })]
    await expect(prepare({ forceRegenerate: true })).rejects.toThrow(/Anmälan.*osänt.*bolag.*mätpunkt.*avtal/)
    expect(io.order).toEqual([])
  })
  it('upphör överenskommelsen mellan förberedelse och köläggning köas inget', async () => {
    current = [agreement(), null]
    await expect(prepare()).rejects.toThrow('AV05')
    expect(io.order).not.toContain('meddelande')
    expect(queued()).toBe(0)
  })

  it.each([['fel nätföretag', { receiverEdielId: '67890' }], ['fel nätområde', { gridAreaCode: 'ABC' }], ['ändrat avtal', { contractHash: 'f'.repeat(64) }]])('%s stoppar', async (_, change) => {
    current = [agreement(change)]
    await expect(prepare()).rejects.toThrow('bilateral_profile_scope_changed')
    expect(io.order).toEqual([])
  })

  it.each([['fel bolag', { companyId: id(99) }], ['fel miljö', { environment: 'test' }]])('ett underlag för %s används aldrig', async (_, change) => {
    current = [agreement(change)]
    await expect(prepare()).rejects.toThrow('receipt_unqualified')
    expect(io.order).toEqual([])
  })

  it('avtalets startdag gäller även H', async () => {
    io.contract.mockResolvedValue({ error: null, data: { id: id(6), company_id: id(1), customer_id: id(2), site_id: id(3), metering_point_id: id(5), status: 'signed', requested_start_mode: 'specific_date', requested_start_date: '2027-03-01' } })
    await expect(prepare()).rejects.toThrow('Z03 får inte starta före avtalets')
    expect(io.order).toEqual([])
  })

  it.each([['ett meddelande med Z22', 'Z22'], ['ett blandat meddelande', "Z25'LIN+2'CCI++Z13'CAV+Z22"]])('%s köas aldrig som H', async (_, reason) => {
    io.render.mockImplementation(async () => ({ messageFamily: 'PRODAT', messageCode: 'Z03', messageVersion: 'E2SE6A', rawPayload: wire(reason) }))
    await expect(prepare()).rejects.toThrow('AV05')
    expect(queued()).toBe(0)
    expect(io.order).not.toContain('meddelande')
  })

  it('ett vanligt byte får aldrig bära Z25', async () => {
    Object.assign(io.switch, { prodat_variant: 'L', prodat_reason: 'Z22' })
    await expect(prepare()).rejects.toThrow('AV05')
    expect(queued()).toBe(0)
    expect(io.rpc).not.toHaveBeenCalledWith('ediel_qualify_bilateral_prodat_switch_preparation_v1', expect.anything())
  })
})

it.each([['26.A:r3', '2027-03-31', true], ['26.A:r4', '2027-03-31', true], ['27.A:r1', '2027-03-31', false],
  ['26.A:r3', '2027-04-01', false], ['26.A:r4', '2027-04-01', false], ['27.A:r1', '2027-04-01', true], ['26.A:r3', '2026-03-31', false], ['25.A:r1', '2026-12-24', false], [null, '2026-12-24', false]] as const)(
  'utgåva %s den %s: %s', (version, day, applies) => { expect(bilateralSourceVersionApplies(version, day)).toBe(applies) })

describe('omedelbart före sändning', () => {
  const message = (changes: Row = {}) => ({ id: id(91), company_id: id(1), environment: io.environment, direction: 'outbound', message_family: 'PRODAT', message_code: 'Z03', raw_payload: wire(),
    source_operation_id: id(4), switch_request_id: id(4), customer_id: id(2), site_id: id(3), metering_point_id: id(5), grid_owner_id: id(55), intent_id: id(90), outbound_request_id: id(50), ...changes }) as unknown as EdielMessageRow
  const check = (row = message()) => z03StartAuthority(row, tokenizeEdifact(row.raw_payload!), id(9))
  beforeEach(() => {
    io.row.mockImplementation(async () => ({ error: null, data: { ...io.switch, status: 'queued', lifecycle_blocked: false, paused_at: null, inbound_z04_message_id: null, outbound_z03_message_id: id(91) } }))
    io.rpc.mockResolvedValue({ data: null, error: null })
  })

  it.each(['test', 'production'] as const)('släpps i %s bara efter en ny läsning i databasen varje gång', async environment => {
    io.environment = environment
    const gate = check()!
    await gate(); await gate()
    expect(io.rpc.mock.calls).toEqual(Array(2).fill(['ediel_require_switch_original_current_v1', { p_company_id: id(1), p_message_id: id(91) }]))
  })

  it('en överenskommelse som återkallas efter köläggning stoppar meddelandet', async () => {
    const gate = check()!
    await gate()
    io.rpc.mockResolvedValue({ data: null, error: { message: 'bilateral_prodat_outbound_current_profile_required' } })
    await expect(gate()).rejects.toThrow(/AV05.*gäller inte längre.*Det har inte skickats/)
  })

  it('går prövningen inte att göra skickas inget', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { message: 'fetch failed' } })
    await expect(check()!()).rejects.toThrow(/AV05.*kunde inte prövas.*Det har inte skickats/)
  })

  it.each([{ company_id: id(99) }, { request_type: 'move_in' }, { prodat_variant: 'L' }, { prodat_variant: null }, { prodat_reason: 'Z22' }, { prodat_reason: null },
    { outbound_z03_message_id: id(92) }, { inbound_z04_message_id: id(93) }, { lifecycle_blocked: true }, { paused_at: '2026-12-24' }, { status: 'cancelled' }, { grid_owner_id: id(56) },
    { requested_start_date: '2027-02-02' }])('ett ändrat byte stoppar: %j', async change => {
    io.row.mockResolvedValue({ error: null, data: { ...io.switch, status: 'queued', lifecycle_blocked: false, paused_at: null, inbound_z04_message_id: null, outbound_z03_message_id: id(91), ...change } })
    await expect(check()!()).rejects.toThrow(/AV05/)
  })

  it('ett Z03 med Z25 utan byte, eller som omsändning, stoppas även i test', async () => {
    io.environment = 'test'
    for (const change of [{ switch_request_id: null }, { source_operation_id: id(77), original_message_id: id(78) }, { source_operation_id: null }]) {
      await expect(check(message(change))!()).rejects.toThrow('AV05')
    }
    expect(io.rpc).not.toHaveBeenCalled()
  })
})
