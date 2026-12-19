// Samlad åtgärdsplan 2026-12-19, avsnitt 13 (delspår 6): AVT-079 purpose decision in the readiness view.
// A fullmakt whose signed purpose needs manual review (missing signed list or
// contradicting purpose fields) must be shown as "behöver granskning", not as
// a fullmakt that is missing or cannot be used. It is still never usable.
import { describe, expect, it, vi } from 'vitest'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'

vi.mock('server-only', () => ({}))

import { manualPoaPurposeDecision } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { buildCustomerCardSnapshot, buildCustomerReadinessItems } from '@/lib/customers/customerCardSnapshot'
import { buildCustomerCardSitePoaReadiness, buildSitePoaReadiness, type SitePoaReadContext } from '@/lib/customers/sitePoaReadiness.server'

type Row = Record<string, unknown>
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = uuid(1), customer = uuid(2), actor = uuid(3), siteA = uuid(4), otherCompany = uuid(99)
const NOW = '2026-10-14T10:00:00.000Z'
const REVIEW_TEXT = 'behöver granskas'

const site = { id: siteA, company_id: company, customer_id: customer, status: 'active', site_name: 'Anläggning A', facility_id: '735999000000000001' } as CustomerSiteRow
const point = { id: uuid(8), company_id: company, customer_id: customer, site_id: siteA, status: 'active', meter_point_id: '735999000000000001' } as MeteringPointRow
function poa(extra: Row = {}): Row {
  return { id: uuid(10), company_id: company, customer_id: customer, site_id: siteA, customer_site_id: null, scope: 'supplier_switch', signed_scope_snapshot: ['supplier_switch'], scope_summary: {}, status: 'signed', accepted_at: '2026-10-01T10:00:00Z', signed_at: '2026-10-01T10:00:00Z', legal_text_version_id: null, valid_from: '2026-10-01', valid_to: null, valid_until: null, expires_at: null, revoked_at: null, signer_name: 'Testperson', signer_identity_number: '200001010000', method: 'admin_recorded', document_id: uuid(11), document_path: 'synthetic/poa.pdf', fullmakt_snapshot: {}, evidence_payload: {}, source: 'admin_upload', created_at: '2026-10-01T10:00:00Z', ...extra }
}
function context(extra: Partial<SitePoaReadContext> = {}): SitePoaReadContext {
  return { companyId: company, customerId: customer, asOf: NOW, parentCoverage: 'complete', actor: { id: actor, companyId: company, isPlatformAdmin: false, canOperate: true }, ...extra }
}
const facility = (rows: Row[], readContext = context()) => buildSitePoaReadiness({ site, meteringPoint: point, powersOfAttorney: rows, scope: 'facility_information_lookup', context: readContext })

// Missing signed list: the column default is never a signed purpose.
const missingList = poa({ signed_scope_snapshot: [] })
// Contradicting fields: the signed list covers the purpose, the summary flag denies it.
const contradicting = poa({ scope_summary: { facility_information_lookup: false } })

describe('purpose review in the site fullmakt readiness', () => {
  it('uses the purpose decision rule that routes these rows to review', () => {
    expect(manualPoaPurposeDecision(missingList, 'facility_information_lookup').decision).toBe('review')
    expect(manualPoaPurposeDecision(contradicting, 'facility_information_lookup').decision).toBe('review')
  })

  it.each([['missing signed list', missingList], ['contradicting purpose fields', contradicting]])('shows %s as needing review, never usable', (_label, row) => {
    const result = facility([row])
    expect(result.usableNow).toBe(false)
    expect(result.kind).toBe('blocked')
    expect(result.powerOfAttorneyId).toBeNull()
    expect(result.explanation).toContain(REVIEW_TEXT)
    expect(result.explanation).not.toContain('Giltig fullmakt med komplett underlag')
  })

  it('keeps the generic missing explanation for a purpose that is simply not signed', () => {
    const denied = poa({ signed_scope_snapshot: ['metering_data'], scope: 'metering_data' })
    expect(manualPoaPurposeDecision(denied, 'facility_information_lookup').decision).toBe('denied')
    const result = facility([denied])
    expect(result.kind).toBe('blocked')
    expect(result.explanation).not.toContain(REVIEW_TEXT)
  })

  it('does not hide an actually usable fullmakt behind a review row', () => {
    const result = facility([missingList, poa({ id: uuid(12) })])
    expect(result).toMatchObject({ kind: 'ready', usableNow: true, powerOfAttorneyId: uuid(12) })
  })

  it('does not claim review when the fullmakt has other defects', () => {
    const revoked = facility([poa({ signed_scope_snapshot: [], revoked_at: '2026-10-05T10:00:00Z' })])
    expect(revoked.explanation).not.toContain(REVIEW_TEXT)
    const noPermission = facility([missingList], context({ actor: { id: actor, companyId: company, isPlatformAdmin: false, canOperate: false } }))
    expect(noPermission.explanation).toBe('Din aktuella behörighet tillåter inte att starta åtgärden.')
  })

  it('keeps the review state undecided when the fullmakt list is incomplete', () => {
    const result = facility([missingList], context({ parentCoverage: 'partial' }))
    expect(result.kind).toBe('unknown')
    expect(result.usableNow).toBeNull()
    expect(result.explanation).toContain(REVIEW_TEXT)
  })

  it('never shows a review state from another company (tenant isolation)', () => {
    const result = facility([{ ...missingList, company_id: otherCompany }])
    expect(result.explanation).not.toContain(REVIEW_TEXT)
    const foreignActor = facility([missingList], context({ actor: { id: actor, companyId: otherCompany, isPlatformAdmin: false, canOperate: true } }))
    expect(foreignActor.explanation).not.toContain(REVIEW_TEXT)
    expect(foreignActor.usableNow).toBeNull()
  })

  it('reaches the customer card readiness list', () => {
    const readiness = buildCustomerCardSitePoaReadiness({ sites: [site], meteringPoints: [point], powersOfAttorney: [missingList], context: context() })
    const snapshot = buildCustomerCardSnapshot({ sites: [site], meteringPoints: [point], powersOfAttorney: [missingList] as never, asOf: NOW, poaReadinessBySiteId: readiness })
    const item = buildCustomerReadinessItems(snapshot).find((entry) => entry.label === 'Fullmakt')
    expect(item).toMatchObject({ ok: false })
    expect(item?.detail).toContain(REVIEW_TEXT)
  })
})
