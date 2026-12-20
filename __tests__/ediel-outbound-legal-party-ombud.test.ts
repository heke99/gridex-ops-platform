// ediel-defect: C2-NAD-FR-RESERV
// A supplier behind the Ediel ombud is the legal sender in NAD+FR (P26.A field
// 207) while the ombud is only the UNB transport sender. The renderer must never
// substitute the UNB sender for the legal party.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { selectedAddressFact, selectedInvoiceeFact } from './fixtures/prodat-ud'
import { buildProdatZ03FromSwitch, buildProdatZ09FromSwitch } from '@/lib/ediel/prodat/compatAdapter'
import { renderProdat, renderProdat26A } from '@/lib/ediel/prodat/engine'
import { buildProdatMessage } from '@/lib/ediel/prodat/buildProdat'
import type { ProdatEngineProductionContext, ProdatLegacyAdapterContext } from '@/lib/ediel/prodat/types'

const io = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(() => { throw new Error('unexpected database access') }),
  getCustomerExportContext: vi.fn(),
  assertEdielTenantActor: vi.fn(),
  readContractRequestedMethodSource: vi.fn(),
  prepareQualifiedBrpSource: vi.fn(),
  resolveCanonicalTenantEdielIdentity: vi.fn(),
}))
vi.mock('@/lib/cis/db-shared', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/cis/db-shared')>(), getCustomerExportContext: io.getCustomerExportContext }))
vi.mock('@/lib/ediel/production/contractRequestedMethodSource', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/ediel/production/contractRequestedMethodSource')>(), readContractRequestedMethodSource: io.readContractRequestedMethodSource }))
vi.mock('@/lib/ediel/production/brpFieldSource', () => ({ prepareQualifiedBrpSource: io.prepareQualifiedBrpSource }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: io.assertEdielTenantActor }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/ediel/tenant/tenantEdielIdentity')>(), resolveCanonicalTenantEdielIdentity: io.resolveCanonicalTenantEdielIdentity }))

// Synthetic market identities: 21660 is only the ombud transport id here, the
// supplier's own legal Ediel id is 12345 and the grid owner is 54321.
const OMBUD = '21660'
const SUPPLIER = '12345'
const GRID_OWNER = '54321'
// Synthetic personal identity number with a valid check digit.
const PERSON = '199001012385'
const point = '735999888000000017'

type Input = Parameters<typeof buildProdatZ09FromSwitch>[0]

function facts() {
  const invoicee = selectedInvoiceeFact(point, 'company', '9', PERSON, ['Street'], '', '12345', 'Town')
  return {
    market: 'electricity',
    endUserAddressObjects: [selectedAddressFact(point, 'company', '9', 'USER', ['Street'])],
    invoiceeObjects: [{ ...invoicee, endUser: { identity: { id: PERSON, qualifier: 'SE2', agency: '260' }, address: invoicee.endUser.address } }],
  }
}

function portal(extra: Record<string, unknown>) {
  return { facilityId: point, customerId: 'USER', customerIdAgency: '89', powerOfAttorneyReference: 'POA', customerName: 'Synthetic', customerAddress: 'Street',
    customerPostalCode: '12345', customerCity: 'Town', customerCountry: 'SE', siteAddress: 'Street', siteCountry: 'SE', gridAreaId: 'TES',
    agreementStartDateTime: '202610010000', validityDateTime: '202610010000', registers: [], balanceResponsibleId: '11111', dependentConditionFacts: facts(), ...extra }
}

function input(portalData: Record<string, unknown>, senderEdielId = OMBUD): Input {
  return {
    actorUserId: 'actor', senderEdielId, receiverEdielId: GRID_OWNER, senderSubAddress: 'DDQ', receiverSubAddress: 'DDQ', applicationReference: '23-DDQ-PRODAT', environment: 'test',
    switchRequest: { id: 'switch', customer_contract_id: 'contract', company_id: 'company', customer_id: 'customer', site_id: 'site', metering_point_id: 'meter', grid_owner_id: 'owner',
      requested_start_date: '2026-10-01', request_type: 'supplier_switch', status: 'draft', current_supplier_name: 'Existing', power_of_attorney_id: 'poa', validation_snapshot: { portalData } },
    site: { id: 'site', company_id: 'company', customer_id: 'customer', facility_id: point, grid_owner_id: 'owner', move_in_date: '2026-10-01', street: 'Street', postal_code: '12345', city: 'Town' },
    meteringPoint: { id: 'meter', company_id: 'company', site_id: 'site', customer_id: 'customer', meter_point_id: point, grid_owner_id: 'owner' },
    gridOwner: { id: 'owner', ediel_id: GRID_OWNER, owner_code: 'TES' },
  // Synthetic partial database rows: fields unused by this adapter are omitted.
  } as unknown as Input
}

const ombudIdentity = { companyId: 'company', environment: 'test', legalActorId: 'legal-actor', legalEdielId: SUPPLIER, transportActorId: 'ombud-actor',
  transportEdielId: OMBUD, roleCodes: ['electricity_supplier'], representedByTransportAgent: true, transportRelationId: 'relation' }

const segments = (raw: string | null | undefined) => (raw ?? '').split("'").map(segment => segment.trim())

beforeEach(() => {
  vi.clearAllMocks()
  io.assertEdielTenantActor.mockResolvedValue(undefined)
  io.resolveCanonicalTenantEdielIdentity.mockResolvedValue(ombudIdentity)
  io.readContractRequestedMethodSource.mockResolvedValue({ status: 'authorized', companyId: 'company', environment: 'test', contractId: 'contract', customerId: 'customer', siteId: 'site',
    meteringPointId: 'meter', pointId: point, identityAgency: '9', legalSenderId: SUPPLIER, legalReceiverId: GRID_OWNER, legalActorId: 'legal', gridArea: 'TES', requestedMethod: 'Z04' })
  io.prepareQualifiedBrpSource.mockResolvedValue({ status: 'authorized', sourceKind: 'signed_contract_brp_declaration', companyId: 'company', environment: 'test', contractId: 'contract',
    customerId: 'customer', siteId: 'site', meteringPointId: 'meter', pointId: point, identityAgency: '9', legalSenderId: SUPPLIER, legalReceiverId: GRID_OWNER, legalActorId: 'legal', gridArea: 'TES', brpEdielId: '11111' })
  const p = input({})
  io.getCustomerExportContext.mockResolvedValue({ companyId: 'company', tenantIssues: [], customer: { id: 'customer', company_id: 'company', personal_number: PERSON, full_name: 'Source Customer' },
    site: { ...p.site, country: 'SE' }, meteringPoint: { ...p.meteringPoint, grid_area_code: 'TES' }, contacts: [], contract: null,
    customerLifeEvent: { status: 'authorized', companyId: 'company', customerId: 'customer', sourceMessageId: 'source', customerVersion: 1, effectiveVersionCount: 1, customerFields: {},
      endUserMasterdata: { street: ['Street'], postCode: '12345', city: 'Town', country: 'SE' } } })
})

describe('switch path for a supplier behind the ombud', () => {
  it('sends NAD+FR with the supplier legal id while UNB carries the ombud', async () => {
    const draft = await buildProdatZ09FromSwitch(input(portal({ reasonForTransaction: 'E32', meteringMethod: 'Z03' })))
    const wire = segments(draft.rawPayload)
    expect(wire).toContain(`NAD+DO+${GRID_OWNER}:160:SVK+++++++SE`)
    expect(wire.find(segment => segment.startsWith('UNB+'))).toMatch(/^UNB\+UNOC:3\+21660:ZZ:DDQ\+54321:ZZ:DDQ\+/)
    expect(wire).toContain(`NAD+FR+${SUPPLIER}:160:SVK+++++++SE`)
    expect(wire).not.toContain(`NAD+FR+${OMBUD}:160:SVK+++++++SE`)
    expect(draft.senderEdielId).toBe(OMBUD)
    expect(io.resolveCanonicalTenantEdielIdentity).toHaveBeenCalledWith({ companyId: 'company', environment: 'test' })
  })

  it('keeps the signed source legal sender on Z03 behind the ombud', async () => {
    const draft = await buildProdatZ03FromSwitch(input(portal({ reasonForTransaction: 'Z22', gridAreaId: 'ERR' })))
    const wire = segments(draft.rawPayload)
    expect(wire).toContain(`NAD+DO+${GRID_OWNER}:160:SVK+++++++SE`)
    expect(wire).toContain('RFF+Z05:TES')
    expect(wire).not.toContain('RFF+Z05:ERR')
    expect(wire.find(segment => segment.startsWith('UNB+'))).toMatch(/^UNB\+UNOC:3\+21660:ZZ:DDQ\+/)
    expect(wire).toContain(`NAD+FR+${SUPPLIER}:160:SVK+++++++SE`)
    expect(wire).not.toContain(`NAD+FR+${OMBUD}:160:SVK+++++++SE`)
  })

  it('stops when the UNB sender is not the tenant transport identity', async () => {
    await expect(buildProdatZ09FromSwitch(input(portal({ reasonForTransaction: 'E32', meteringMethod: 'Z03' }), '99999')))
      .rejects.toThrow('prodat_switch_transport_sender_identity_mismatch')
  })

  it('stops with a clear error when the tenant legal identity cannot be resolved', async () => {
    io.resolveCanonicalTenantEdielIdentity.mockRejectedValue(new Error('tenant_legal_ediel_identity_not_unique:company:test:0:0'))
    await expect(buildProdatZ09FromSwitch(input(portal({ reasonForTransaction: 'E32', meteringMethod: 'Z03' }))))
      .rejects.toThrow('tenant_legal_ediel_identity_not_unique')
  })
})

describe('PRODAT renderer legal sender', () => {
  const context = (legalSenderId?: string | null): ProdatLegacyAdapterContext => ({
    code: 'Z03', bgmReference: 'DOC1', transactionReference: 'LI1', senderEdielId: OMBUD, receiverEdielId: GRID_OWNER,
    ...(legalSenderId === undefined ? {} : { legalSenderId }), legalReceiverId: GRID_OWNER,
    customerName: 'Kund', customerId: PERSON, customerIdCodeListQualifier: 'SE2', meterPointId: point, gridAreaId: 'TES', startDate: '2026-10-01',
    customerAddress: 'Gatan 1', customerCity: 'Stad', customerPostalCode: '12345', customerCountry: 'SE', siteAddress: 'Gatan 1', siteCity: 'Stad', sitePostalCode: '12345', siteCountry: 'SE',
    reasonForTransaction: 'Z22', meteringMethod: 'Z03', powerOfAttorneyReference: 'POA', balanceResponsibleId: '11111',
  })
  const preview = { reasonForTransaction: 'Z22', meteringMethod: 'Z03' }
  const render = (legalSenderId: unknown) => renderProdat({ code: 'Z03', mode: 'test', variant: 'L', portalSnapshot: preview,
    actor: { senderEdielId: OMBUD, receiverEdielId: GRID_OWNER }, route: { applicationReference: '23-DDQ-PRODAT' },
    version: { selectedVersion: 'E2SE6A', messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A' },
    // Untyped callers (JavaScript, casts) are still stopped at runtime.
    context: { ...context(), legalSenderId } as ProdatEngineProductionContext })

  it('renders NAD+FR from the legal sender and never from the UNB sender', () => {
    expect(render(SUPPLIER).segments).toContain(`NAD+FR+${SUPPLIER}:160:SVK+++++++SE`)
    const legacy = renderProdat26A({ context: context(SUPPLIER), portalSnapshot: preview })
    expect(legacy.segments).toContain(`NAD+FR+${SUPPLIER}:160:SVK+++++++SE`)
    expect(legacy.segments).not.toContain(`NAD+FR+${OMBUD}:160:SVK+++++++SE`)
  })

  it.each([undefined, null, '', '   '])('stops the renderer instead of falling back to the UNB sender when the legal sender is %j', (legalSenderId) => {
    expect(() => render(legalSenderId)).toThrow('prodat_legal_sender_required:Z03')
  })

  it.each([undefined, null, '', '   '])('stops a send-mode legacy render when the legal sender is %j', (legalSenderId) => {
    expect(() => renderProdat26A({ context: context(legalSenderId) })).toThrow('prodat_legal_sender_required:Z03')
  })

  it('stops the generic PRODAT message builder instead of falling back to the UNB sender', () => {
    const input = (legalSenderId?: string) => ({ companyId: 'company', role: 'supplier', businessCode: 'Z03', sender: { edielId: OMBUD }, receiver: { edielId: GRID_OWNER },
      ...(legalSenderId === undefined ? {} : { legalSenderId }),
      meteringPoint: { id: 'OBJECT' }, customer: { id: 'CUSTOMER', idAgency: '89' as const, name: 'Customer' }, dates: { createdAt: '2026-09-17T12:00:00Z', startDate: '2026-10-01' },
      codedAttributes: { Z13: 'Z22' }, references: { documentReference: 'DOC1', LI: 'CASE', Z05: 'TES', ANJ: 'AUTH' }, environment: 'test' as const,
      dependentConditionFacts: { market: 'electricity' as const, endUserAddressObjects: [selectedAddressFact('OBJECT', 'company', '9', 'CUSTOMER')],
        invoiceeObjects: [selectedInvoiceeFact('OBJECT', 'company', '9', 'CUSTOMER')] } }) as Parameters<typeof buildProdatMessage>[0]
    const built = buildProdatMessage(input(SUPPLIER))
    expect(segments(built.rawEdifact)).toContain(`NAD+FR+${SUPPLIER}:160:SVK+++++++SE`)
    expect(built.rawEdifact).toContain(`UNB+UNOC:3+${OMBUD}`)
    for (const legalSenderId of [undefined, '', '   ']) expect(() => buildProdatMessage(input(legalSenderId))).toThrow('prodat_legal_sender_required:Z03')
  })

  it('keeps the DB01-locked AGT test adapter on its own AGT actor until it gets the ombud envelope (steps 4 and 12)', () => {
    // agtEngine renders a portal-snapshot test message whose UNB sender is the
    // tenant's own AGT actor. An empty or blank legal sender still stops.
    const rendered = renderProdat26A({ context: { ...context(), senderEdielId: SUPPLIER }, portalSnapshot: preview })
    expect(rendered.segments).toContain(`NAD+FR+${SUPPLIER}:160:SVK+++++++SE`)
    expect(() => renderProdat26A({ context: context(''), portalSnapshot: preview })).toThrow('prodat_legal_sender_required:Z03')
  })
})
