// The Z03 states the invoicee and the fullmakt from the customer's own contract
// and fullmakt, and a customer's switch is sent only in a live company's
// production environment. Synthetic data only.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/poaMailFakeDb'

const io = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createFakeDb>, rpc: vi.fn(), masterdata: vi.fn(), event: vi.fn(), approval: vi.fn(), decision: vi.fn(), route: vi.fn(), beforeWrite: null as (() => void) | null }))
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const COMPANY = id(1), CUSTOMER = id(2), SITE = id(3), POINT = id(4), SWITCH = id(5), ACTOR = id(6), CONTRACT = id(7), POA = id(8)
const RANDOM = '0123456789abcdef0123456789abcdef'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  const query = io.db.client.from(table) as { update: (value: unknown) => unknown; returns?: () => unknown }
  query.returns ??= () => query
  const update = query.update.bind(query)
  query.update = (value) => { io.beforeWrite?.(); io.beforeWrite = null; return update(value) }
  return query
}, rpc: (...args: unknown[]) => io.rpc(...args) } }))
vi.mock('@/lib/ediel/production/customerMasterdataSource', () => ({ prepareCustomerMasterdataSource: (...args: unknown[]) => io.masterdata(...args) }))
vi.mock('@/lib/ediel/production/contractRequestedMethodSource', () => ({ readContractRequestedMethodSource: vi.fn() }))
vi.mock('@/lib/ediel/production/brpFieldSource', () => ({ prepareQualifiedBrpSource: vi.fn() }))
vi.mock('@/lib/operations/db', () => ({ createSupplierSwitchEvent: (_client: unknown, ...args: unknown[]) => io.event(...args) }))
vi.mock('@/lib/ediel/flows/shared', () => ({ resolveOutboundRuntimeEnvironment: (...args: unknown[]) => io.route(...args) }))
vi.mock('@/lib/ediel/productionSendApproval', () => ({ getProductionSendApprovalBlocker: (...args: unknown[]) => io.approval(...args) }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: (...args: unknown[]) => io.decision(...args) }))

import { ensureSwitchSendBasis } from '@/lib/operations/switchSendBasis'
import { resolveSwitchEnvironment } from '@/lib/operations/switchEnvironment'
import { poaEdielReference } from '@/lib/customers/poaEdielReference'
import { appendPoaSigningEvidence, buildPoaSigningEvidence } from '@/lib/customers/poaSigningEvidence'
import { findPowerOfAttorneyByEdielReference } from '@/lib/customers/poaEdielReferenceLookup'

type Json = Record<string, unknown>
const run = () => ensureSwitchSendBasis({ companyId: COMPANY, switchRequestId: SWITCH, actorUserId: ACTOR, environment: 'production' })
const request = () => io.db.tables.supplier_switch_requests[0]
const snapshot = () => request().validation_snapshot as { portalData: Json; sendBasis: Json; other?: unknown }
const contract = () => io.db.tables.customer_contracts[0]
const separate = (address: Json) => Object.assign(contract(), { billing_address_same_as_site: false, invoice_recipient: 'Synt Betalare', ...address })

beforeEach(() => {
  vi.clearAllMocks(); io.beforeWrite = null
  io.db = createFakeDb({
    supplier_switch_requests: [{ id: SWITCH, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, metering_point_id: POINT, contract_id: CONTRACT, customer_contract_id: null,
      power_of_attorney_id: null, requested_start_date: '2027-04-01', status: 'queued', prodat_variant: 'L', prodat_reason: 'Z22', submitted_at: null, outbound_z03_message_id: null,
      validation_snapshot: { other: 'kept', portalData: { channel: 'web' } }, updated_at: '2027-01-01T00:00:00.000Z' }],
    metering_points: [{ id: POINT, company_id: COMPANY, customer_id: CUSTOMER, ediel_metering_point_id: null, ediel_reference: null, meter_point_id: '735999100000000010' }],
    customer_contracts: [{ id: CONTRACT, company_id: COMPANY, customer_id: CUSTOMER, invoice_recipient: null, billing_street: null, billing_postal_code: null, billing_city: null, billing_country: null, billing_address_same_as_site: true }],
    powers_of_attorney: [{ id: POA, company_id: COMPANY, customer_id: CUSTOMER, status: 'signed', revoked_at: null, power_of_attorney_reference: `poa_${RANDOM}` }],
  })
  io.rpc.mockResolvedValue({ data: POA, error: null })
  io.masterdata.mockResolvedValue({ customerIdentity: { id: '191212121212', qualifier: 'SE2', agency: '260' }, sourceKind: 'signed_contract_masterdata', sourceReference: 'synt', sourceDigest: 'd'.repeat(64),
    endUserMasterdata: { nameParts: ['Synt Kund'], streetParts: ['Provgatan 1'], postalCode: '11122', city: 'Stockholm', country: 'SE' } })
  io.approval.mockResolvedValue(null); io.decision.mockResolvedValue({ allowed: true }); io.route.mockResolvedValue('production')
})

describe('the basis of the Z03', () => {
  it('writes the invoicee and the fullmakt from the customer\'s own contract and fullmakt, traceably', async () => {
    expect(await run()).toEqual({ ok: true, written: true })
    expect(snapshot()).toMatchObject({ other: 'kept', portalData: { channel: 'web', powerOfAttorneyReference: RANDOM },
      sendBasis: { contractId: CONTRACT, powerOfAttorneyId: POA, powerOfAttorneyReference: RANDOM, writtenBy: ACTOR, customerMasterdata: { reference: 'synt' } } })
    const [fact] = (snapshot().portalData.dependentConditionFacts as { invoiceeObjects: Json[] }).invoiceeObjects
    expect(fact).toMatchObject({ meteringPointId: '735999100000000010', invoicee: { identity: { id: '191212121212' } }, source: { reference: `customer_contract:${CONTRACT}` } })
    expect(snapshot().portalData.invoicee).toBeUndefined()
    expect(request().power_of_attorney_id).toBe(POA)
    expect(io.event).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ eventType: 'send_basis_written', companyId: COMPANY, switchRequestId: SWITCH }))
  })
  it('writes nothing when nothing has changed', async () => {
    await run()
    expect(await run()).toEqual({ ok: true, written: false })
    expect(io.event).toHaveBeenCalledTimes(1)
  })
  it('states a separate billing address in the form PRODAT sends', async () => {
    separate({ billing_street: 'Fakturavägen 9', billing_postal_code: '222 33', billing_city: 'Lund', billing_country: 'Sverige' })
    await run()
    expect(snapshot().portalData.invoicee).toMatchObject({ name: 'Synt Betalare', address: 'Fakturavägen 9', postalCode: '22233', city: 'Lund', country: 'SE' })
  })
  it('the same address with a space in the postcode is not a separate invoicee', async () => {
    separate({ billing_street: 'Provgatan 1', billing_postal_code: '111 22', billing_city: 'Stockholm', billing_country: 'SE' })
    expect(await run()).toMatchObject({ ok: true }); expect(snapshot().portalData.invoicee).toBeUndefined()
  })
  it('follows a corrected contract until the switch is sent', async () => {
    await run()
    separate({ billing_street: 'Fakturavägen 9', billing_postal_code: '22233', billing_city: 'Lund', billing_country: 'SE' })
    expect(await run()).toEqual({ ok: true, written: true })
    expect(snapshot().portalData.invoicee).toMatchObject({ city: 'Lund' })
    request().submitted_at = '2027-01-02T00:00:00Z'; contract().billing_city = 'Malmö'
    expect(await run()).toEqual({ ok: true, written: false })
    expect(snapshot().portalData.invoicee).toMatchObject({ city: 'Lund' })
  })
  it('never replaces what somebody else has written', async () => {
    request().validation_snapshot = { portalData: { powerOfAttorneyReference: 'STAFF-1', dependentConditionFacts: { invoiceeObjects: [{ by: 'staff' }] }, invoicee: { by: 'staff' } } }
    expect(await run()).toMatchObject({ ok: true })
    expect(snapshot().portalData).toEqual({ powerOfAttorneyReference: 'STAFF-1', dependentConditionFacts: { invoiceeObjects: [{ by: 'staff' }] }, invoicee: { by: 'staff' } })
    expect(io.masterdata).not.toHaveBeenCalled()
  })
  it('keeps a value that is written at the same moment', async () => {
    io.beforeWrite = () => Object.assign(request(), { updated_at: '2027-01-01T00:00:01.000Z', validation_snapshot: { portalData: { powerOfAttorneyReference: 'STAFF-2' } } })
    expect(await run()).toMatchObject({ ok: true, written: true })
    expect(snapshot().portalData.powerOfAttorneyReference).toBe('STAFF-2')
    expect(snapshot().portalData.dependentConditionFacts).toBeDefined()
  })
  it.each<[string, string, () => void]>([
    ['the billing address is incomplete', 'billing_address_incomplete', () => separate({ billing_street: 'Fakturavägen 9', billing_postal_code: null, billing_city: 'Lund' })],
    ['there is no valid fullmakt', 'valid_power_of_attorney_missing', () => io.rpc.mockResolvedValue({ data: null, error: null })],
    ['the fullmakt is withdrawn', 'valid_power_of_attorney_missing', () => { io.db.tables.powers_of_attorney[0].revoked_at = '2027-01-01T00:00:00Z' }],
    ['the fullmakt belongs to another company', 'valid_power_of_attorney_missing', () => { io.db.tables.powers_of_attorney[0].company_id = id(99) }],
    ['the signed customer details are missing', 'customer_masterdata_source_missing', () => io.masterdata.mockRejectedValue(new Error('customer_masterdata_source_held:synt'))],
    ['the point has no ID', 'meter_point_id_missing', () => { io.db.tables.metering_points[0].meter_point_id = null }],
    ['the start date is missing', 'contract_start_date_missing', () => { request().requested_start_date = null }],
  ])('stops and writes nothing when %s', async (_name, code, change) => {
    change()
    expect(await run()).toMatchObject({ ok: false, blockers: [{ code }] })
    expect(request().validation_snapshot).toEqual({ other: 'kept', portalData: { channel: 'web' } }); expect(io.event).not.toHaveBeenCalled()
  })
  it('does not reach a switch in another company', async () => {
    expect(await ensureSwitchSendBasis({ companyId: id(99), switchRequestId: SWITCH, actorUserId: ACTOR, environment: 'production' })).toMatchObject({ ok: false, blockers: [{ code: 'supplier_switch_request_missing_or_out_of_scope' }] })
  })
})

describe('the fullmakt\'s reference in Ediel', () => {
  it.each([[`poa_${RANDOM}`, RANDOM], ['FM-2027-1', 'FM-2027-1'], ['x'.repeat(49), POA.replace(/-/g, '')], [null, POA.replace(/-/g, '')]])('%s fits the field and leads back to the fullmakt', async (publicReference, expected) => {
    const poa = io.db.tables.powers_of_attorney[0]; poa.power_of_attorney_reference = publicReference
    const reference = poaEdielReference(poa as { id: string; power_of_attorney_reference: string | null })
    expect(reference).toBe(expected); expect(reference.length).toBeLessThanOrEqual(35)
    expect(await findPowerOfAttorneyByEdielReference(COMPANY, reference)).toEqual({ id: POA, customer_id: CUSTOMER })
    expect(await findPowerOfAttorneyByEdielReference(id(99), reference)).toBeNull()
  })
})

it('the mail with the fullmakt states the reference that the Z03 uses', () => {
  const evidence = buildPoaSigningEvidence({ id: POA, company_id: COMPANY, power_of_attorney_reference: `poa_${RANDOM}`, signed_at: '2027-01-01T10:00:00Z',
    document_path: 'synt/fullmakt.pdf', metadata: { document_archive: { path: 'synt/fullmakt.pdf', sha256: 'a'.repeat(64) } } })
  expect(appendPoaSigningEvidence('Hej', evidence)).toContain(`(RFF+ANJ) anges samma fullmakt med referensen ${RANDOM}.`)
})

describe('the environment of a customer\'s switch', () => {
  const resolve = (more: Partial<Parameters<typeof resolveSwitchEnvironment>[0]> = {}) => resolveSwitchEnvironment({ companyId: COMPANY, ...more })
  it('is production for a live company', async () => {
    expect(await resolve()).toEqual({ ok: true, environment: 'production' })
    expect(io.decision).toHaveBeenCalledWith(COMPANY, 'ediel.production.send')
  })
  it.each([['canonical_production_not_live:draft', 'production_not_activated'], ['canonical_production_not_live:paused', 'production_not_activated'], ['first_live_send_approval_required', 'production_send_locked']])('stops on %s and never becomes a test message', async (reason, code) => {
    io.approval.mockResolvedValue(reason)
    const result = await resolve()
    expect(result).toMatchObject({ ok: false, blockers: [{ code }] })
    expect(JSON.stringify(result)).toContain('Starta bolag i drift')
  })
  it('stops when the go-live decision does not allow production', async () => {
    io.decision.mockResolvedValue({ allowed: false })
    expect(await resolve()).toMatchObject({ ok: false, blockers: [{ code: 'production_not_activated' }] })
  })
  it('stops on a test route, also for a live company', async () => {
    io.route.mockResolvedValue('test')
    expect(await resolve({ communicationRouteId: id(30) })).toMatchObject({ ok: false, blockers: [{ code: 'environment_mismatch' }] })
  })
  it('stops on a route that cannot be placed', async () => {
    io.route.mockRejectedValue(new Error('environment_not_resolved: synt'))
    expect(await resolve({ communicationRouteId: id(30) })).toMatchObject({ ok: false, blockers: [{ code: 'environment_not_resolved' }] })
  })
  it('is test only when the caller asks for it by name, and then not on a production route', async () => {
    expect(await resolve({ requested: 'test' })).toEqual({ ok: true, environment: 'test' })
    expect(await resolve({ requested: 'test', communicationRouteId: id(30) })).toMatchObject({ ok: false, blockers: [{ code: 'environment_mismatch' }] })
  })
})
