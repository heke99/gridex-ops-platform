// Samlad åtgärdsplan 2026-12-19, avsnitt 13 (2v): the readiness view shows a
// customer-wide fullmakt as ready for facility information on each of the
// customer's facilities (owner decision: a fullmakt without facility within the
// same company and customer covers all that customer's facilities; each use is
// bound to one facility). Supplier switch stays facility-bound (Z03 gate).
// Owner decision 2v: the newest valid fullmakt wins over an older site-bound one.
import { describe, expect, it, vi } from 'vitest'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'

vi.mock('server-only', () => ({}))

import { buildCustomerCardSitePoaReadiness, buildSitePoaReadiness, type SitePoaReadContext } from '@/lib/customers/sitePoaReadiness.server'

type Row = Record<string, unknown>
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = uuid(1), customer = uuid(2), actor = uuid(3), siteA = uuid(4), siteB = uuid(5)
const otherCompany = uuid(90), otherCustomer = uuid(91)
const NOW = '2026-10-14T10:00:00.000Z'

const site = (id = siteA): CustomerSiteRow => ({ id, company_id: company, customer_id: customer, status: 'active', site_name: id, facility_id: '735999000000000001' } as CustomerSiteRow)
const point = (siteId = siteA): MeteringPointRow => ({ id: siteId === siteA ? uuid(8) : uuid(9), company_id: company, customer_id: customer, site_id: siteId, status: 'active', meter_point_id: '735999000000000001' } as MeteringPointRow)
function poa(extra: Row = {}): Row {
  return { id: uuid(10), company_id: company, customer_id: customer, site_id: null, customer_site_id: null, metering_point_id: null, scope: 'supplier_switch', signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'], scope_summary: {}, status: 'signed', accepted_at: '2026-10-01T10:00:00Z', signed_at: '2026-10-01T10:00:00Z', legal_text_version_id: null, valid_from: '2026-10-01', valid_to: null, valid_until: null, expires_at: null, revoked_at: null, signer_name: 'Testperson', signer_identity_number: '200001010000', method: 'admin_recorded', document_id: uuid(11), document_path: 'synthetic/poa.pdf', fullmakt_snapshot: {}, evidence_payload: {}, source: 'admin_upload', created_at: '2026-10-01T10:00:00Z', ...extra }
}
function context(extra: Partial<SitePoaReadContext> = {}): SitePoaReadContext {
  return { companyId: company, customerId: customer, asOf: NOW, parentCoverage: 'complete', actor: { id: actor, companyId: company, isPlatformAdmin: false, canOperate: true }, ...extra }
}
const readiness = (rows: Row[], scope: 'facility_information_lookup' | 'supplier_switch', siteId = siteA) =>
  buildSitePoaReadiness({ site: site(siteId), meteringPoint: point(siteId), powersOfAttorney: rows, scope, context: context() })

describe('customer-wide fullmakt in the site readiness view', () => {
  it('is ready for facility information on every facility of the same customer', () => {
    const byId = buildCustomerCardSitePoaReadiness({ sites: [site(siteA), site(siteB)], meteringPoints: [point(siteA), point(siteB)], powersOfAttorney: [poa()], context: context() })
    for (const siteId of [siteA, siteB]) {
      expect(byId[siteId].facility).toMatchObject({ kind: 'ready', usableNow: true, siteId, powerOfAttorneyId: uuid(10) })
    }
  })

  it('stays facility-bound for supplier switch (Z03 requires the facility)', () => {
    expect(readiness([poa()], 'supplier_switch').usableNow).not.toBe(true)
    expect(readiness([poa({ site_id: siteA })], 'supplier_switch')).toMatchObject({ kind: 'ready', usableNow: true })
  })

  it.each([
    ['another company', { company_id: otherCompany }],
    ['another customer', { customer_id: otherCustomer }],
  ])('does not cover a facility for %s', (_name, changes) => {
    expect(readiness([poa(changes)], 'facility_information_lookup')).toMatchObject({ usableNow: false, kind: 'blocked', powerOfAttorneyId: null })
    expect(readiness([poa(changes)], 'facility_information_lookup').rows).toEqual([])
  })

  it('does not treat a metering-point-only or contradictory row as customer-wide', () => {
    expect(readiness([poa({ metering_point_id: uuid(8) })], 'facility_information_lookup').usableNow).not.toBe(true)
    expect(readiness([poa({ site_id: siteA, customer_site_id: siteB })], 'facility_information_lookup').usableNow).not.toBe(true)
    // The acceptance record froze another facility than the row says.
    const frozenB = { acceptance_parties: { schema: 'gridex_poa_acceptance_parties_v1', facility: { site_id: siteB } } }
    expect(readiness([poa({ evidence_payload: frozenB })], 'facility_information_lookup').usableNow).not.toBe(true)
  })

  it('holds, rather than hides, a row naming this facility whose acceptance record froze another facility', () => {
    const frozenB = { acceptance_parties: { schema: 'gridex_poa_acceptance_parties_v1', facility: { site_id: siteB } } }
    const result = readiness([poa({ site_id: siteA, evidence_payload: frozenB })], 'facility_information_lookup')
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0].usableNow).toBeNull()
    expect(result.usableNow).not.toBe(true)
  })

  it('holds a supplier-switch row naming this facility whose acceptance record froze another facility', () => {
    const frozenB = { acceptance_parties: { schema: 'gridex_poa_acceptance_parties_v1', facility: { site_id: siteB } } }
    const result = readiness([poa({ site_id: siteA, evidence_payload: frozenB })], 'supplier_switch')
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0].usableNow).not.toBe(true)
    expect(result.usableNow).not.toBe(true)
    // The same row frozen for this facility is usable for the switch.
    const frozenA = { acceptance_parties: { schema: 'gridex_poa_acceptance_parties_v1', facility: { site_id: siteA } } }
    expect(readiness([poa({ site_id: siteA, evidence_payload: frozenA })], 'supplier_switch')).toMatchObject({ kind: 'ready', usableNow: true })
  })

  it('a fullmakt bound to facility B still does not cover facility A', () => {
    expect(readiness([poa({ site_id: siteB })], 'facility_information_lookup').usableNow).not.toBe(true)
  })

  it('the newest valid fullmakt wins over an older site-bound one, in any input order', () => {
    const olderSite = poa({ id: uuid(20), site_id: siteA, created_at: '2026-09-01T10:00:00Z', accepted_at: '2026-09-01T10:00:00Z', signed_at: '2026-09-01T10:00:00Z', valid_from: '2026-09-01' })
    const newerWide = poa({ id: uuid(21), created_at: '2026-10-05T10:00:00Z', accepted_at: '2026-10-05T10:00:00Z', signed_at: '2026-10-05T10:00:00Z', valid_from: '2026-10-05' })
    for (const rows of [[olderSite, newerWide], [newerWide, olderSite]]) {
      expect(readiness(rows, 'facility_information_lookup')).toMatchObject({ kind: 'ready', powerOfAttorneyId: uuid(21) })
    }
    // An invalid newer row does not win; the older valid site-bound row stays usable.
    const revokedWide = { ...newerWide, revoked_at: '2026-10-10T10:00:00Z' }
    expect(readiness([revokedWide, olderSite], 'facility_information_lookup')).toMatchObject({ kind: 'ready', powerOfAttorneyId: uuid(20) })
  })
})
