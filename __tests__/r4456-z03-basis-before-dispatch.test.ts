// r4456: PB.03, NY.53, NY.63, SV.07
// Underlaget prövas innan ett utskick skapas. Stoppas det finns inget utskick kvar, så att knappen är kvar
// och handläggaren kan försöka igen från samma ställe när underlaget är rättat.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const id = (n: number) => `16160000-0000-4000-8000-${String(n).padStart(12, '0')}`
const io = vi.hoisted(() => ({ order: [] as string[], existing: null as unknown, power: null as string | null, requestPower: null as string | null, ownDocument: true, environment: 'test', start: '2027-02-01' as string | null, kind: { request_type: 'switch', prodat_variant: 'L' }, eligibility: vi.fn(), origin: vi.fn(), inputs: [] as unknown[], signed: vi.fn(), context: vi.fn(), method: vi.fn(), brp: vi.fn(), gateway: vi.fn(), render: vi.fn(), createInput: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/flows/switchEnvironment', () => ({ resolveSwitchRuntimeEnvironment: async () => io.environment }))
vi.mock('@/lib/ediel/production/firstZ03Consent', () => ({
  firstZ03Allowed: async () => true, requireZ03Automation: io.eligibility, registerZ03Origin: io.origin,
}))
vi.mock('@/lib/ediel/production/signedContractCheck', () => ({ ensureSignedContractSources: io.signed }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string) => ({ data: name === 'ediel_replace_unsent_switch_z03_v1' ? { status: 'none' } : { ok: true, power_of_attorney_id: io.power }, error: null }) } }))
vi.mock('@/lib/legal/authorizationChain', () => ({ resolveAuthorizationDocumentIdForPowerOfAttorney: async () => id(13) }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: () => {
  const q = { eq: () => q, maybeSingle: async () => ({ data: io.ownDocument ? { id: id(12) } : null, error: null }) }
  return q
} }))
vi.mock('@/lib/cis/db', () => ({
  findOpenOutboundBySource: async () => io.existing, repairOutboundRequestCommunicationRoute: vi.fn(), updateOutboundRequestStatus: vi.fn(),
  createOutboundRequest: async (input: unknown) => { io.order.push('utskick skapat'); io.createInput = input; return { id: id(50) } },
  cancelSupplierSwitchOutboundAttemptsForReplacement: async () => { io.order.push('äldre försök avbrutet') },
}))
vi.mock('@/lib/cis/db-shared', () => ({ getCustomerExportContext: io.context }))
vi.mock('@/lib/ediel/production/contractRequestedMethodSource', () => ({ readContractRequestedMethodSource: io.method }))
vi.mock('@/lib/ediel/production/brpFieldSource', () => ({ prepareQualifiedBrpSource: io.brp }))
vi.mock('@/lib/ediel/production/z03StartAuthority', () => ({ assertZ03ContractStart: async () => undefined }))
vi.mock('@/lib/ediel/core/kernel', () => ({ finalizeCanonicalOutboundDraft: vi.fn(), resolveCanonicalOutboundContext: vi.fn() }))
vi.mock('@/lib/ediel/outbox/createOutboxItem', () => ({ createOutboxItem: vi.fn() }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), linkEdielMessage: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/masterdata/db', () => ({
  getGridOwnerById: async () => ({ id: id(55), company_id: id(1), ediel_id: '54321', environment: io.environment, is_active: true, lifecycle_status: 'active' }),
  getCustomerSiteById: async () => ({ id: id(3), company_id: id(1), customer_id: id(2), grid_owner_id: id(55) }),
  getMeteringPointById: async () => ({ id: id(5), company_id: id(1), customer_id: id(2), site_id: id(3), grid_owner_id: id(55), grid_area_code: 'TES', meter_point_id: '735999888000000017' }),
}))
vi.mock('@/lib/operations/db', () => ({ createSupplierSwitchEvent: vi.fn(), getSupplierSwitchRequestById: async () => ({ id: id(4), company_id: id(1), customer_id: id(2), site_id: id(3), metering_point_id: id(5),
  grid_owner_id: id(55), customer_contract_id: id(6), authorization_document_id: id(12), power_of_attorney_id: io.requestPower, requested_start_date: io.start, ...io.kind }) }))
vi.mock('@/lib/ediel/prodat', () => ({ allocateProdatSwitchWireReferences: () => ({ interchangeReference: 'I', messageReference: '1', transactionReference: 'T', documentReference: 'D' }) }))
vi.mock('@/lib/ediel/flows/prodatSwitchCancellation', () => ({ prepareAndQueueSwitchCancellation: vi.fn() }))
vi.mock('@/lib/ediel/intent/switchRenderGateway', () => ({ renderAndQueueNormalSwitch: io.gateway, assertSwitchRenders: io.render }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: async (args: unknown) => { io.inputs.push(args); io.order.push('avsikt skapad'); return { id: id(90), validationStatus: 'validated' } } }))
vi.mock('@/lib/ediel/core/productionGuards', () => ({ isEdielPortalParty: () => true }))
vi.mock('@/lib/ediel/flows/routeDecisionContext', () => ({ resolveDecisionBackedOutboundContext: async () => ({ environment: io.environment, senderEdielId: '40001', receiverEdielId: '54321', route: { id: id(11) }, routeDecision: { edielRouteProfileId: id(10) } }) }))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry', () => ({ resolveCanonicalRulePack: async () => ({ originalVersion: '26.A:r3', unhAssociationCode: 'E2SE6A', fieldMatrixVersion: '26.A', rulePackId: id(20), messageProfileId: id(21), profileKey: 'key' }) }))

import { prepareAndQueueEdielZ03 } from '@/lib/ediel/flows/prodatSwitch'

const prepare = (changes: Record<string, unknown> = {}) => prepareAndQueueEdielZ03({ actorUserId: id(9), switchRequestId: id(4), environment: 'test', ...changes })
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-10T12:00:00Z') })
  io.start = '2027-02-01'; io.kind = { request_type: 'switch', prodat_variant: 'L' }
  io.power = id(14); io.requestPower = id(14); io.ownDocument = true
  io.environment = 'test'; io.inputs = []; io.eligibility.mockReset(); io.origin.mockReset()
  io.signed.mockReset().mockResolvedValue(undefined)
  vi.clearAllMocks(); io.order = []; io.existing = null
  io.context.mockResolvedValue({}); io.method.mockResolvedValue({ status: 'authorized' }); io.brp.mockResolvedValue({ status: 'authorized' }); io.render.mockResolvedValue(undefined)
  io.gateway.mockResolvedValue({ message: { id: id(91) }, queuedFromDraft: false })
})

afterEach(() => vi.useRealTimers())

describe('underlaget för Z03 prövas före utskicket', () => {
  it.each([
    ['kundens uppgifter', () => io.context.mockRejectedValue(Error('customer_masterdata_source_held:registered_masterdata_revoked')), 'customer_masterdata_source_held:registered_masterdata_revoked'],
    ['mätmetoden', () => io.method.mockResolvedValue({ status: 'held', missing: ['unique_authentic_new_agreement_requested_method_declaration'] }), 'prodat_new_agreement_requested_method_held:unique_authentic_new_agreement_requested_method_declaration Begärd mätmetod'],
    ['balansansvarig', () => io.brp.mockResolvedValue({ status: 'held', missing: ['registered_brp_not_approved'] }), 'prodat_new_agreement_brp_held:registered_brp_not_approved Balansansvarig är registrerad men inte godkänd.'],
    ['avtalets faktureringsadress', () => io.render.mockRejectedValue(Error('prodat_invoicee_held:contract_billing_address_incomplete')), 'prodat_invoicee_held:contract_billing_address_incomplete'],
  ])('saknas %s skapas inget, och samma försök går igenom när det är rättat', async (_, stop, message) => {
    stop()
    for (const forceRegenerate of [false, true]) await expect(prepare({ forceRegenerate })).rejects.toThrow(message)
    expect(io.order).toEqual([])
    expect(io.gateway).not.toHaveBeenCalled()
    io.context.mockResolvedValue({}); io.method.mockResolvedValue({ status: 'authorized' }); io.brp.mockResolvedValue({ status: 'authorized' }); io.render.mockResolvedValue(undefined)
    expect(await prepare()).toEqual({ id: id(91) })
    expect(io.order).toEqual(['utskick skapat', 'avsikt skapad'])
  })

  it('prövar just ärendets bolag, kund, anläggning, avtal och startdag', async () => {
    await prepare()
    const scope = { companyId: id(1), actorUserId: id(9), environment: 'test', customerId: id(2), siteId: id(3), meteringPointId: id(5) }
    const at = '2027-01-31T23:00:00.000Z'
    for (const [index, checkOnly] of [false, true].entries()) {
      expect(io.signed).toHaveBeenNthCalledWith(index + 1, {
        ...scope, at, checkOnly, requestedStartDate: '2027-02-01', contractId: id(6),
      })
    }
    expect(io.signed.mock.invocationCallOrder[0]).toBeLessThan(io.context.mock.invocationCallOrder[0])
    expect(io.context).toHaveBeenCalledExactlyOnceWith({ ...scope, requireCustomerMasterdata: true, asOf: at })
    expect(io.method).toHaveBeenCalledExactlyOnceWith({ companyId: id(1), contractId: id(6), actorUserId: id(9), environment: 'test' })
    expect(io.brp).toHaveBeenCalledExactlyOnceWith({ ...scope, contractId: id(6), at, supplyPeriodId: null })
  })

  it('ett nytt försök avbryter det äldre först när underlaget finns', async () => {
    await prepare({ forceRegenerate: true })
    expect(io.order).toEqual(['äldre försök avbrutet', 'utskick skapat', 'avsikt skapad'])
  })

  it('vid avvikelse innan första beredning lämnas utskicket orört', async () => {
    io.signed.mockRejectedValueOnce(Error('contract_check_signature'))
    await expect(prepare()).rejects.toThrow('contract_check_signature')
    expect(io.context).not.toHaveBeenCalled()
    expect(io.order).toEqual([])
  })

  it('tvist som upptäcks vid omläsning stoppar meddelandet', async () => {
    io.signed.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('contract_check_dispute'))
    await expect(prepare()).rejects.toThrow('contract_check_dispute')
    expect(io.gateway).not.toHaveBeenCalled()
    expect(io.order).toEqual(['utskick skapat'])
  })

  it('ett befintligt utskick får en läskontroll av avtalskällorna utan ny beredning', async () => {
    io.existing = { id: id(50), operation_id: id(4), customer_id: id(2), site_id: id(3), metering_point_id: id(5), payload: { environment: 'test' } }
    await prepare()
    expect(io.context).not.toHaveBeenCalled()
    expect(io.signed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ checkOnly: true }))
    expect(io.order).toEqual(['avsikt skapad'])
  })
})


it('samma indata för automatik och manuellt ger exakt samma underlag till ordinarie renderare', async () => {
  io.environment = 'production'
  const first = await prepare({ environment: 'production' })
  const outbound = io.createInput
  const second = await prepare({ environment: 'production', manualZ03: true })
  expect(io.eligibility).toHaveBeenCalledExactlyOnceWith(id(1), id(6))
  expect(io.origin).toHaveBeenNthCalledWith(1,id(1),id(6),id(4),id(90),id(9),false)
  expect(io.origin).toHaveBeenNthCalledWith(2,id(1),id(6),id(4),id(90),id(9),true)
  expect(io.inputs).toHaveLength(2)
  expect(io.inputs[1]).toStrictEqual(io.inputs[0])
  expect(io.createInput).toStrictEqual(outbound)
  expect(io.gateway.mock.calls[1]).toStrictEqual(io.gateway.mock.calls[0])
  expect(second).toStrictEqual(first)
  expect(JSON.stringify([io.inputs, io.gateway.mock.calls, outbound])).not.toMatch(/manualZ03|z03_automation|gridex_first_z03/)
})

describe('startdagens gränser gäller på alla vägar', () => {
  const byte = { request_type: 'switch', prodat_variant: 'L' }
  const inflytt = { request_type: 'move_in', prodat_variant: 'LK' }
  it.each([
    ['byte 440 dagar fram', byte, '2028-03-25', /mer än 14 månader fram/],
    ['byte dagen efter sista tillåtna dag', byte, '2028-03-11', /mer än 14 månader fram/],
    ['byte 13 dagar fram', byte, '2027-01-23', /för nära/],
    ['byte i förrgår', byte, '2027-01-08', /för nära/],
    ['inflyttning i går', inflytt, '2027-01-09', /har redan passerat/],
    ['inflyttning 440 dagar fram', inflytt, '2028-03-25', /mer än 14 månader fram/],
    ['saknad startdag', byte, null, /Startdagen saknas/],
  ])('%s stoppas och inget skapas', async (_, kind, start, message) => {
    io.kind = kind; io.start = start
    for (const forceRegenerate of [false, true]) {
      const error = await prepare({ forceRegenerate }).catch((cause: unknown) => cause as Error)
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toMatch(message)
      expect((error as Error).message).not.toMatch(/Z03|PRODAT|canonical|Handbok/)
    }
    expect(io.order).toEqual([]); expect(io.gateway).not.toHaveBeenCalled()
  })
  it.each([['byte 14 dagar fram', byte, '2027-01-24'], ['byte på dagen 14 månader fram', byte, '2028-03-10'], ['inflyttning i dag', inflytt, '2027-01-10']])(
    '%s går igenom', async (_, kind, start) => {
      io.kind = kind; io.start = start
      expect(await prepare()).toEqual({ id: id(91) })
    })
})

describe('fullmakten ska gälla ärendets avtal och anläggning', () => {
  it.each([
    ['ärendets enda fullmakt gäller ett annat avtal', () => { io.requestPower = id(15) }, /fullmakt gäller inte det här avtalet/],
    ['ingen fullmakt gäller avtalet', () => { io.power = null; io.requestPower = null }, /ingen giltig fullmakt/],
    ['dokumentet hör till en annan fullmakt', () => { io.ownDocument = false }, /fullmaktsdokument hör inte till/],
  ])('%s: inget skapas', async (_, setup, message) => {
    setup()
    for (const forceRegenerate of [false, true]) await expect(prepare({ forceRegenerate })).rejects.toThrow(message)
    expect(io.order).toEqual([]); expect(io.gateway).not.toHaveBeenCalled()
  })
  it('rätt fullmakt följer med anmälan, även när ärendet saknar en egen', async () => {
    io.requestPower = null
    expect(await prepare()).toEqual({ id: id(91) })
    expect(JSON.stringify(io.createInput)).toContain(id(14))
  })
})
