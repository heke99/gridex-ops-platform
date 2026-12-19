// Samlad åtgärdsplan 2026-12-19, svar 2v: a fullmakt signed by a company's
// authorised representative through the e-mail link is valid immediately. Once
// its private PDF is archived and bound it is sendable: readiness view, mail
// evidence gate and the manual facility-mail selection rules all accept it at
// the moment of acceptance, also when acceptance falls just after Swedish
// midnight. Rows mirror what gridex_accept_poa_signing_link_v1 and
// gridex_complete_poa_signing_link_archive_v1 (20261219190000) write.
import { describe, expect, it, vi } from 'vitest'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'

vi.mock('server-only', () => ({}))

import { hasExternallySendablePoa } from '@/lib/customers/poaReadiness'
import { poaMailEvidenceFingerprint, poaMailEvidenceIssues } from '@/lib/email/poaMailEvidence'
import { manualPoaIsCurrentlyValid, manualPoaPurposeDecision, poaScopeAllows } from '@/lib/customer-operations/manualGridOwnerSendGuards'
import { poaCoversFacility } from '@/lib/customer-operations/poaFacilityCoverage'
import { buildSitePoaReadiness, type SitePoaReadContext } from '@/lib/customers/sitePoaReadiness.server'

type Row = Record<string, unknown>
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = uuid(1), customer = uuid(2), actor = uuid(3), site = uuid(4), point = uuid(5), contract = uuid(6), poaId = uuid(7), link = uuid(8)
const ORG_NUMBER = '5560000000'
const sha = 'c'.repeat(64)
const path = `companies/${company}/customers/${customer}/powers-of-attorney/${poaId}/fullmakt-${sha}.pdf`

/** Stockholm calendar date of an instant, as the SQL computes valid_from. */
const stockholmDate = (instant: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date(instant))

function representativePoa(acceptedAt: string, options: { personalNumber?: string | null; archived?: boolean } = {}): Row {
  const validFrom = stockholmDate(acceptedAt)
  const validTo = (() => { const d = new Date(`${validFrom}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10) })()
  const row: Row = {
    id: poaId, company_id: company, customer_id: customer, site_id: site, customer_site_id: site, metering_point_id: point,
    contract_id: contract, customer_contract_id: contract, scope: 'supplier_switch', status: 'signed',
    signed_at: acceptedAt, accepted_at: acceptedAt, valid_from: validFrom, valid_to: validTo, valid_until: validTo,
    expires_at: new Date(Date.parse(`${validTo}T00:00:00Z`) + 86_400_000 - 3_600_000).toISOString(),
    revoked_at: null, source: 'ops_poa_signing_link', accepted_source: 'ops_poa_signing_link', method: 'email_link',
    signer_name: 'Rita Representant, firmatecknare', signer_identity_number: options.personalNumber === undefined ? '198505051238' : options.personalNumber,
    legal_text_version_id: null, legal_bundle_version_document_id: uuid(9),
    signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'],
    scope_summary: { scopes: ['supplier_switch', 'facility_information_lookup'] },
    fullmakt_snapshot: { schema: 'ops_poa_signing_link_v1', signing_link_id: link, scopes: ['supplier_switch', 'facility_information_lookup'],
      customer: { name: 'Bolaget AB', identity: ORG_NUMBER }, signer: { name: 'Rita Representant, firmatecknare', role: 'firmatecknare' } },
    evidence_payload: { source: 'ops_poa_signing_link', capture_type: 'structured_complete', capture_source: 'poa_signing_link',
      signing_link_id: link, accepted_at: acceptedAt, verification_reference: 'poa_verification_1', ip_address: '192.0.2.10',
      ip_address_source: 'signer_reported', signing_method: 'email_link', bankid: false, signer_kind: 'authorized_representative',
      signer_role: 'firmatecknare' },
    document_id: null, document_path: null, reference: 'poa_verification_1',
    metadata: { poa_signing_link_id: link, poa_signing_link_archive_pending: true },
    created_at: acceptedAt, updated_at: acceptedAt,
  }
  if (options.archived === false) return row
  row.document_id = uuid(10)
  row.document_path = path
  row.metadata = { poa_signing_link_id: link, poa_signing_link_archive_pending: false,
    document_archive: { storage_bucket: 'customer-documents', sha256: sha, path, evidence_sha256: poaMailEvidenceFingerprint(row) } }
  return row
}

const siteRow = { id: site, company_id: company, customer_id: customer, status: 'active', site_name: 'Kontoret', facility_id: '735999000000000017',
  grid_owner_id: uuid(11), grid_area_code: 'TEST', price_area_code: 'SE3', move_in_date: null, current_supplier_name: 'Testleverantör' } as CustomerSiteRow
const pointRow = { id: point, company_id: company, customer_id: customer, site_id: site, status: 'active', meter_point_id: '735999000000000017',
  grid_owner_id: uuid(11), grid_area_code: 'TEST', price_area_code: 'SE3' } as MeteringPointRow
function context(asOf: string, extra: Partial<SitePoaReadContext> = {}): SitePoaReadContext {
  return { companyId: company, customerId: customer, asOf, parentCoverage: 'complete',
    actor: { id: actor, companyId: company, isPlatformAdmin: false, canOperate: true }, customerIdentity: ORG_NUMBER, ...extra }
}

describe('representative-signed link fullmakt is sendable as soon as it is archived', () => {
  it.each([
    ['daytime', '2026-12-19T12:00:00.000Z'],
    ['just after Swedish midnight (UTC is still the day before)', '2026-12-19T23:30:00.000Z'],
  ])('at the moment of acceptance (%s)', (_name, acceptedAt) => {
    const now = new Date(Date.parse(acceptedAt) + 60_000)
    const row = representativePoa(acceptedAt)

    // Mail evidence gate and the externally-sendable rule.
    expect(poaMailEvidenceIssues(row)).toEqual([])
    expect(hasExternallySendablePoa(row, { customerIdentity: ORG_NUMBER })).toBe(true)

    // The manual facility-mail selection rules (findValidPowerOfAttorney).
    expect(poaCoversFacility(row, { companyId: company, customerId: customer, siteId: site })).toMatchObject({ ok: true, coverage: 'site' })
    expect(manualPoaIsCurrentlyValid(row, now)).toBe(true)
    expect(poaScopeAllows(row, 'facility_information_lookup')).toBe(true)
    expect(manualPoaPurposeDecision(row, 'facility_information_lookup').decision).toBe('allowed')

    // The readiness view: ready for both facility information and supplier switch.
    const input = { site: siteRow, meteringPoint: pointRow, powersOfAttorney: [row], context: context(now.toISOString()) }
    expect(buildSitePoaReadiness({ ...input, scope: 'facility_information_lookup' })).toMatchObject({ kind: 'ready', usableNow: true, powerOfAttorneyId: poaId })
    expect(buildSitePoaReadiness({ ...input, scope: 'supplier_switch' })).toMatchObject({ kind: 'ready', usableNow: true, powerOfAttorneyId: poaId })
  })

  it('a representative without a known personal number is sendable on the company organisation number', () => {
    const acceptedAt = '2026-12-19T12:00:00.000Z'
    const row = representativePoa(acceptedAt, { personalNumber: null })
    expect(poaMailEvidenceIssues(row)).toEqual([])
    expect(hasExternallySendablePoa(row, { customerIdentity: ORG_NUMBER })).toBe(true)
    expect(hasExternallySendablePoa(row, { customerIdentity: null })).toBe(false)
  })

  it('is held back, not refused for validity, while the archive is pending', () => {
    const acceptedAt = '2026-12-19T12:00:00.000Z'
    const row = representativePoa(acceptedAt, { archived: false })
    expect(manualPoaIsCurrentlyValid(row, new Date(Date.parse(acceptedAt) + 60_000))).toBe(true)
    expect(poaMailEvidenceIssues(row).map((issue) => issue.code)).toEqual(['poa_private_archive_pending'])
    expect(hasExternallySendablePoa(row, { customerIdentity: ORG_NUMBER })).toBe(false)
    const readiness = buildSitePoaReadiness({ site: siteRow, meteringPoint: pointRow, powersOfAttorney: [row],
      scope: 'facility_information_lookup', context: context(new Date(Date.parse(acceptedAt) + 60_000).toISOString()) })
    expect(readiness.usableNow).not.toBe(true)
  })
})
