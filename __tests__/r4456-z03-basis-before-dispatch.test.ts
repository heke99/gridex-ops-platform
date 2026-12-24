// r4456: PB.03, NY.53, NY.63, SV.07
// Underlaget prövas innan ett utskick skapas. Stoppas det finns inget utskick kvar, så att knappen är kvar
// och handläggaren kan försöka igen från samma ställe när underlaget är rättat.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const id = (n: number) => `16160000-0000-4000-8000-${String(n).padStart(12, '0')}`
const io = vi.hoisted(() => ({ order: [] as string[], existing: null as unknown, context: vi.fn(), method: vi.fn(), brp: vi.fn(), gateway: vi.fn(), render: vi.fn(), createInput: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string) => ({ data: name === 'ediel_replace_unsent_switch_z03_v1' ? { status: 'none' } : { ok: true }, error: null }) } }))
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
  getGridOwnerById: async () => ({ id: id(55), company_id: id(1), ediel_id: '54321', environment: 'test', is_active: true, lifecycle_status: 'active' }),
  getCustomerSiteById: async () => ({ id: id(3), company_id: id(1), customer_id: id(2), grid_owner_id: id(55) }),
  getMeteringPointById: async () => ({ id: id(5), company_id: id(1), customer_id: id(2), site_id: id(3), grid_owner_id: id(55), grid_area_code: 'TES', meter_point_id: '735999888000000017' }),
}))
vi.mock('@/lib/operations/db', () => ({ createSupplierSwitchEvent: vi.fn(), getSupplierSwitchRequestById: async () => ({ id: id(4), company_id: id(1), customer_id: id(2), site_id: id(3), metering_point_id: id(5),
  grid_owner_id: id(55), customer_contract_id: id(6), authorization_document_id: id(12), requested_start_date: '2027-02-01', request_type: 'switch', prodat_variant: 'L' }) }))
vi.mock('@/lib/ediel/prodat', () => ({ allocateProdatSwitchWireReferences: () => ({ interchangeReference: 'I', messageReference: '1', transactionReference: 'T', documentReference: 'D' }) }))
vi.mock('@/lib/ediel/flows/prodatSwitchCancellation', () => ({ prepareAndQueueSwitchCancellation: vi.fn() }))
vi.mock('@/lib/ediel/intent/switchRenderGateway', () => ({ renderAndQueueNormalSwitch: io.gateway, assertSwitchRenders: io.render }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: async () => { io.order.push('avsikt skapad'); return { id: id(90), validationStatus: 'validated' } } }))
vi.mock('@/lib/ediel/core/productionGuards', () => ({ isEdielPortalParty: () => true }))
vi.mock('@/lib/ediel/flows/routeDecisionContext', () => ({ resolveDecisionBackedOutboundContext: async () => ({ environment: 'test', senderEdielId: '40001', receiverEdielId: '54321', route: { id: id(11) }, routeDecision: { edielRouteProfileId: id(10) } }) }))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry', () => ({ resolveCanonicalRulePack: async () => ({ originalVersion: '26.A:r3', unhAssociationCode: 'E2SE6A', fieldMatrixVersion: '26.A', rulePackId: id(20), messageProfileId: id(21), profileKey: 'key' }) }))

import { prepareAndQueueEdielZ03 } from '@/lib/ediel/flows/prodatSwitch'

const prepare = (changes: Record<string, unknown> = {}) => prepareAndQueueEdielZ03({ actorUserId: id(9), switchRequestId: id(4), environment: 'test', ...changes })
beforeEach(() => {
  vi.clearAllMocks(); io.order = []; io.existing = null
  io.context.mockResolvedValue({}); io.method.mockResolvedValue({ status: 'authorized' }); io.brp.mockResolvedValue({ status: 'authorized' }); io.render.mockResolvedValue(undefined)
  io.gateway.mockResolvedValue({ message: { id: id(91) }, queuedFromDraft: false })
})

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
    expect(io.context).toHaveBeenCalledExactlyOnceWith({ ...scope, requireCustomerMasterdata: true, asOf: at })
    expect(io.method).toHaveBeenCalledExactlyOnceWith({ companyId: id(1), contractId: id(6), actorUserId: id(9), environment: 'test' })
    expect(io.brp).toHaveBeenCalledExactlyOnceWith({ ...scope, contractId: id(6), at, supplyPeriodId: null })
  })

  it('ett nytt försök avbryter det äldre först när underlaget finns', async () => {
    await prepare({ forceRegenerate: true })
    expect(io.order).toEqual(['äldre försök avbrutet', 'utskick skapat', 'avsikt skapad'])
  })

  it('ett utskick som redan finns återanvänds utan ny prövning; meddelandet prövar själv', async () => {
    io.existing = { id: id(50), operation_id: id(4), customer_id: id(2), site_id: id(3), metering_point_id: id(5), payload: { environment: 'test' } }
    await prepare()
    expect(io.context).not.toHaveBeenCalled()
    expect(io.order).toEqual(['avsikt skapad'])
  })
})
