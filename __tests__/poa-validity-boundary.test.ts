// API01.03: en fullmakt slutar gälla exakt vid sin giltighetsgräns. Läsning och
// alla användningsvägar använder samma regel: valid_to/valid_until gäller hela
// den svenska kalenderdagen (gränsen är nästa midnatt Europe/Stockholm), och
// den tidigaste av valid_to, valid_until och expires_at vinner.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ rows: {} as Record<string, Array<Record<string, unknown>>> }))

vi.mock('@/lib/supabase/service', () => {
  function builder(table: string) {
    const rows = () => db.rows[table] ?? []
    const chain: Record<string, unknown> = {}
    for (const name of ['select', 'eq', 'in', 'is', 'or', 'order', 'limit', 'neq', 'gte', 'lte', 'not', 'filter', 'match']) {
      chain[name] = () => chain
    }
    chain.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null })
    chain.single = async () => ({ data: rows()[0] ?? null, error: null })
    chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve({ data: rows(), error: null }).then(resolve, reject)
    return chain
  }
  return { supabaseService: { from: (table: string) => builder(table) } }
})

vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: async () => ({ ok: true, client: { id: 'client-1', company_id: '11111111-1111-4111-8111-111111111111', scopes: ['customer_power_of_attorney.read'] } }),
  logIntegrationApiRequest: async () => undefined,
}))

import { NextRequest } from 'next/server'
import {
  derivePowerOfAttorneyLifecycleStatus,
  effectivePowerOfAttorneyStatus,
  powerOfAttorneyValidityEnd,
} from '@/lib/customers/poaReadiness'
import { resolveAuthorizationForOperation } from '@/lib/customer-operations/customerSiteProcessContext'
import { getSignedPowerOfAttorneyCoverage } from '@/lib/operations/powerOfAttorneyWorkflow'
import { resolveCurrentInfoRequestScopeAuthorization } from '@/lib/onboarding/infoRequestAuthorization'
import { findActiveAuthorization } from '@/lib/ediel/inboundRequestAutomation'
import { validateCandidate } from '@/lib/ediel/prodatContext'
import { evaluateCustomerOpsMasterReadiness } from '@/lib/opsMaster/readiness'
import { verifyAuthorizationScopeCoverage } from '@/lib/legal/authorizationChain'
import { handleSimplePartnerApi } from '@/lib/partner-api/simple'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const OTHER_COMPANY = '99999999-9999-4999-8999-999999999999'
const CUSTOMER = '22222222-2222-4222-8222-222222222222'
const SITE = '33333333-3333-4333-8333-333333333333'
const POA = '44444444-4444-4444-8444-444444444444'
const DOC = '55555555-5555-4555-8555-555555555555'

// Gränsen är midnatt i Stockholm efter sista giltiga dag.
const CASES = [
  // sommartid (+02:00)
  { label: 'sommar', validTo: '2026-07-15', boundary: '2026-07-15T22:00:00.000Z' },
  // vintertid (+01:00)
  { label: 'vinter', validTo: '2026-12-31', boundary: '2026-12-31T23:00:00.000Z' },
  // sista dag före höstens omställning: midnatt är fortfarande sommartid
  { label: 'DST höst (dagen före)', validTo: '2026-10-24', boundary: '2026-10-24T22:00:00.000Z' },
  // omställningsdagen själv (25 timmar lång)
  { label: 'DST höst (omställningsdagen)', validTo: '2026-10-25', boundary: '2026-10-25T23:00:00.000Z' },
  // sista dag före vårens omställning: midnatt är fortfarande vintertid
  { label: 'DST vår (dagen före)', validTo: '2027-03-27', boundary: '2027-03-27T23:00:00.000Z' },
] as const

const shift = (iso: string, ms: number) => new Date(Date.parse(iso) + ms)

function signedPoa(validTo: string, extra: Record<string, unknown> = {}) {
  return {
    id: POA, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE,
    scope: 'supplier_switch', status: 'signed', signed_at: '2026-01-01T10:00:00Z', accepted_at: '2026-01-01T10:00:00Z',
    signer_name: 'Syntetisk Testperson', method: 'bankid', valid_from: '2026-01-01', valid_to: validTo, valid_until: null,
    revoked_at: null, expires_at: null, document_id: DOC, signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'],
    scope_summary: { scopes: ['supplier_switch', 'facility_information_lookup'] }, created_at: '2026-01-01T10:00:00Z', reference: 'POA-1',
    ...extra,
  }
}

const moments = (boundary: string) => [
  ['1 ms före', shift(boundary, -1), false],
  ['exakt vid', new Date(boundary), true],
  ['1 ms efter', shift(boundary, 1), true],
] as const

afterEach(() => {
  vi.useRealTimers()
  db.rows = {}
})

describe('gemensam regel: giltighetsgräns och effektiv status', () => {
  it.each(CASES)('$label: gränsen är nästa Stockholmsmidnatt', ({ validTo, boundary }) => {
    expect(powerOfAttorneyValidityEnd(signedPoa(validTo))?.toISOString()).toBe(boundary)
  })

  for (const { label, validTo, boundary } of CASES) {
    it.each(moments(boundary))(`${label}: %s gränsen`, (_name, now, expired) => {
      const poa = signedPoa(validTo)
      expect(effectivePowerOfAttorneyStatus(poa, now)).toBe(expired ? 'expired' : 'signed')
      expect(derivePowerOfAttorneyLifecycleStatus(poa, { now })).toBe(expired ? 'expired' : 'valid')
    })
  }

  it('explicita slutstatusar vinner över beräknat utgångsdatum', () => {
    const after = new Date('2027-02-01T00:00:00Z')
    expect(effectivePowerOfAttorneyStatus(signedPoa('2026-12-31', { status: 'revoked', revoked_at: '2026-12-01T10:00:00Z' }), after)).toBe('revoked')
    expect(effectivePowerOfAttorneyStatus(signedPoa('2026-12-31', { status: 'replaced' }), after)).toBe('replaced')
    expect(effectivePowerOfAttorneyStatus(signedPoa('2026-12-31', { status: 'superseded' }), after)).toBe('superseded')
    expect(effectivePowerOfAttorneyStatus(signedPoa('2026-12-31', { status: 'expired' }), after)).toBe('expired')
    // återkallad via revoked_at men med lagrad status signed: inte omdöpt till expired
    expect(effectivePowerOfAttorneyStatus(signedPoa('2026-12-31', { revoked_at: '2026-12-01T10:00:00Z' }), after)).toBe('signed')
    expect(derivePowerOfAttorneyLifecycleStatus(signedPoa('2026-12-31', { revoked_at: '2026-12-01T10:00:00Z' }), { now: after })).toBe('revoked')
  })

  it('utan slutdatum ändras inget och okänd status förblir lagrad', () => {
    const now = new Date('2030-01-01T00:00:00Z')
    expect(effectivePowerOfAttorneyStatus(signedPoa('', { valid_to: null }), now)).toBe('signed')
    expect(effectivePowerOfAttorneyStatus(signedPoa('2026-12-31', { status: 'cancelled' }), now)).toBe('cancelled')
    expect(effectivePowerOfAttorneyStatus(signedPoa('2026-12-31', { status: 'draft' }), now)).toBe('expired')
  })

  it('tidigaste av valid_to, valid_until och expires_at vinner (fail closed)', () => {
    expect(powerOfAttorneyValidityEnd(signedPoa('2026-12-31', { valid_until: '2026-12-30' }))?.toISOString()).toBe('2026-12-30T23:00:00.000Z')
    expect(powerOfAttorneyValidityEnd(signedPoa('2026-12-31', { expires_at: '2026-12-31T00:00:00+00:00' }))?.toISOString()).toBe('2026-12-31T00:00:00.000Z')
    expect(powerOfAttorneyValidityEnd(signedPoa('', { valid_to: null, valid_until: '2026-12-31' }))?.toISOString()).toBe('2026-12-31T23:00:00.000Z')
    expect(effectivePowerOfAttorneyStatus(signedPoa('ogiltigt'), new Date('2020-01-01T00:00:00Z'))).toBe('expired')
  })

  it('valid_from gäller från början av den svenska dagen', () => {
    const poa = signedPoa('2027-12-31', { valid_from: '2027-03-28' })
    expect(derivePowerOfAttorneyLifecycleStatus(poa, { now: new Date('2027-03-27T22:59:59.999Z') })).toBe('signed')
    expect(derivePowerOfAttorneyLifecycleStatus(poa, { now: new Date('2027-03-27T23:00:00.000Z') })).toBe('valid')
  })
})

describe('användningsvägar nekar från samma ögonblick', () => {
  const DST = CASES[4] // 2027-03-27, gräns 23:00Z

  beforeEach(() => vi.useFakeTimers())

  it.each(moments(DST.boundary))('resolveAuthorizationForOperation %s gränsen', async (_name, now, expired) => {
    vi.setSystemTime(now)
    db.rows.powers_of_attorney = [signedPoa(DST.validTo)]
    db.rows.customer_authorization_documents = []
    const result = await resolveAuthorizationForOperation({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, requiredScope: 'supplier_switch' })
    expect(result.powerOfAttorneyId).toBe(expired ? null : POA)
    expect(result.blockers.some(blocker => blocker.code === 'valid_site_authorization_missing')).toBe(expired)
  })

  it.each(moments(DST.boundary))('resolveAuthorizationForOperation: scope från fullmakten %s gränsen', async (_name, now, expired) => {
    vi.setSystemTime(now)
    db.rows.powers_of_attorney = [signedPoa(DST.validTo, { valid_to: '2099-12-31' })]
    db.rows.customer_authorization_documents = [{ id: DOC, site_id: SITE, power_of_attorney_id: POA, status: 'active' }]
    db.rows.authorization_scopes = [{ id: 's1', status: 'active', revoked_at: null, valid_from: '2026-01-01', valid_to: DST.validTo, covers_current_supplier_contract: true }]
    const result = await resolveAuthorizationForOperation({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, requiredScope: 'supplier_switch' })
    expect(result.blockers.some(blocker => blocker.code === 'authorization_scope_missing')).toBe(expired)
  })

  it.each(moments(DST.boundary))('getSignedPowerOfAttorneyCoverage %s gränsen', async (_name, now, expired) => {
    vi.setSystemTime(now)
    db.rows.powers_of_attorney = [signedPoa(DST.validTo)]
    const coverage = await getSignedPowerOfAttorneyCoverage({ companyId: COMPANY, customerId: CUSTOMER, powerOfAttorneyId: POA })
    expect(coverage === null).toBe(expired)
  })

  it.each(moments(CASES[1].boundary))('resolveCurrentInfoRequestScopeAuthorization %s gränsen (UTC-datum är fortfarande valid_to)', async (_name, now, expired) => {
    vi.setSystemTime(now)
    db.rows.authorization_scopes = [{ id: 's1', company_id: COMPANY, customer_id: CUSTOMER, authorization_document_id: DOC, status: 'active', revoked_at: null,
      valid_from: '2026-01-01', valid_to: '2099-12-31', covers_grid_owner_data: true, created_at: '2026-01-01T10:00:00Z' }]
    db.rows.customer_authorization_documents = [{ id: DOC, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, metering_point_id: null,
      power_of_attorney_id: POA, customer_contract_id: null, document_type: 'power_of_attorney', status: 'active' }]
    db.rows.powers_of_attorney = [signedPoa(CASES[1].validTo)]
    db.rows.customer_contracts = []
    const result = await resolveCurrentInfoRequestScopeAuthorization({ company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, metering_point_id: null })
    expect(result.gridOwnerDocumentId).toBe(expired ? null : DOC)
  })

  it.each(moments(DST.boundary))('findActiveAuthorization (inkommande Ediel) %s gränsen', async (_name, now, expired) => {
    vi.setSystemTime(now)
    db.rows.customer_contracts = []
    db.rows.powers_of_attorney = [signedPoa(DST.validTo)]
    const result = await findActiveAuthorization({ companyId: COMPANY, customerId: CUSTOMER, customerSiteId: SITE, meteringPointId: null })
    expect(result.status).toBe(expired ? 'missing_authorization' : 'active_power_of_attorney')
  })

  it('findActiveAuthorization tar aldrig en annan tenants fullmakt', async () => {
    vi.setSystemTime(new Date('2027-01-01T00:00:00Z'))
    db.rows.customer_contracts = []
    db.rows.powers_of_attorney = [signedPoa('2099-12-31', { company_id: OTHER_COMPANY })]
    const result = await findActiveAuthorization({ companyId: COMPANY, customerId: CUSTOMER, customerSiteId: SITE, meteringPointId: null })
    expect(result.status).toBe('missing_authorization')
  })

  it.each(moments(DST.boundary))('PRODAT-kandidat %s gränsen', (_name, now, expired) => {
    vi.setSystemTime(now)
    const issues = validateCandidate({ switchRow: {}, customer: null, site: null, meteringPoint: null, gridOwner: null, route: null, poa: signedPoa(DST.validTo) })
    expect(issues.some(issue => issue.code === 'poa_expired')).toBe(expired)
  })

  it.each(moments(DST.boundary))('ops-readiness %s gränsen', (_name, now, expired) => {
    vi.setSystemTime(now)
    const readiness = evaluateCustomerOpsMasterReadiness({
      customerId: CUSTOMER, sites: [{ id: SITE, status: 'active' }], powersOfAttorney: [signedPoa(DST.validTo)],
    })
    expect(readiness.siteReadiness[0]?.hasActivePowerOfAttorney).toBe(!expired)
  })

  it.each(moments(CASES[1].boundary))('verifyAuthorizationScopeCoverage %s gränsen (UTC-datum är fortfarande valid_to)', async (_name, now, expired) => {
    vi.setSystemTime(now)
    db.rows.authorization_scopes = [{ id: 's1', status: 'active', revoked_at: null, valid_to: CASES[1].validTo, covers_grid_owner_data: true, authorization_document_id: DOC }]
    const result = await verifyAuthorizationScopeCoverage({ companyId: COMPANY, customerId: CUSTOMER, required: ['grid_owner_data'] })
    expect(result.covered).toBe(!expired)
  })
})

describe('läsväg: partner-API (simple) visar expired från gränsen', () => {
  beforeEach(() => vi.useFakeTimers())

  it.each(moments(CASES[2].boundary))('GET powerofattorney %s gränsen', async (_name, now, expired) => {
    vi.setSystemTime(now)
    db.rows.customers = [{ id: CUSTOMER, customer_reference: 'C-1', customer_number: '1' }]
    db.rows.customer_sites = [{ id: SITE, customer_id: CUSTOMER, facility_reference: 'S-1' }]
    db.rows.powers_of_attorney = [{ ...signedPoa(CASES[2].validTo), power_of_attorney_reference: 'poa_1' }]
    const request = new NextRequest('http://gridex.test/api/partner/v1/customer/C-1/site/S-1/powerofattorney')
    const response = await handleSimplePartnerApi(request, 'GET', ['customer', 'C-1', 'site', 'S-1', 'powerofattorney'])
    expect(response?.status).toBe(200)
    // The public simple handler answers this path; its body is the flat contract shape.
    const body = await response!.json() as { status: string; valid_to: string }
    expect(body.status).toBe(expired ? 'expired' : 'signed')
    expect(body.valid_to).toBe(CASES[2].validTo)
  })

  it('återkallad fullmakt visas som revoked även efter gränsen', async () => {
    vi.setSystemTime(new Date('2027-06-01T00:00:00Z'))
    db.rows.customers = [{ id: CUSTOMER, customer_reference: 'C-1', customer_number: '1' }]
    db.rows.customer_sites = [{ id: SITE, customer_id: CUSTOMER, facility_reference: 'S-1' }]
    db.rows.powers_of_attorney = [{ ...signedPoa('2026-12-31', { status: 'revoked', revoked_at: '2026-11-01T10:00:00Z' }), power_of_attorney_reference: 'poa_1' }]
    const response = await handleSimplePartnerApi(new NextRequest('http://gridex.test/x'), 'GET', ['customer', 'C-1', 'site', 'S-1', 'powerofattorney'])
    expect(((await response!.json()) as { status: string }).status).toBe('revoked')
  })
})
