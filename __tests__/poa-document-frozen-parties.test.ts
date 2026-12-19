// Contract review 2026-12-17: AVT-061 (a first PDF must show the parties frozen at
// acceptance, never a later company/site profile) and AVT-062 (approved validity
// and an unambiguous facility on the PDF, today's status kept out of the bytes).
// Calls the real archive/renderer over the in-memory Supabase port.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown as FakeDb }))
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return io.db.client } }))

import { ensurePoaPdfArchive, PoaAcceptanceIdentityUncertainError } from '@/lib/customers/poaDocuments'

const A = '11111111-1111-4111-8111-111111111111'
const OWNER = '22222222-2222-4222-8222-222222222222'
const P = '33333333-3333-4333-8333-333333333333'
const P2 = '44444444-4444-4444-8444-444444444444'
const scope = { companyId: A, customerId: 'customer-a', powerOfAttorneyId: P }
const acceptedAt = '2026-10-01T10:00:00Z'

function frozenParties(overrides: Row = {}): Row {
  return {
    schema: 'gridex_poa_acceptance_parties_v1', captured_by: 'database_trigger', captured_at: acceptedAt, accepted_at: acceptedAt,
    holder: { company_id: A, name: 'Approved Holder AB', organization_number: '559999-9984' }, executor: null,
    customer: { customer_id: 'customer-a', found: true, name: 'Synthetic Alpha', identity: '19900101-0000' },
    facility: { site_id: 'site-a', found: true, facility_id: '735999000000000017', street: 'Approved Street 1', postal_code: '111 22', city: 'Stockholm' },
    metering_point: { id: null, found: false, metering_point_id: null, site_facility_id: null },
    validity: { valid_from: '2026-10-01', valid_to: '2027-09-30', valid_until: null },
    ...overrides,
  }
}
function poaRow(id: string, overrides: Row = {}): Row {
  return {
    id, company_id: A, customer_id: 'customer-a', customer_site_id: 'site-a', site_id: 'site-a', status: 'signed', source: 'website_api',
    reference: `POA-${id.slice(0, 4)}`, method: 'website_acceptance', accepted_at: acceptedAt, signer_name: 'Synthetic Alpha',
    signer_identity_number: '19900101-0000', valid_from: '2026-10-01', valid_to: '2027-09-30', signed_scope_snapshot: ['supplier_switch'],
    fullmakt_snapshot: { legal_text: { body: 'Exact approved authorization text.', title: 'Fullmakt', version: 'v1' } },
    evidence_payload: { verification_reference: `verification-${id.slice(0, 4)}`, ip_address: '192.0.2.10', ip_address_source: 'signer_reported',
      acceptance_parties: frozenParties() },
    metadata: {}, document_path: null, updated_at: '2026-10-01T10:00:01Z', ...overrides,
  }
}
function seed(poas: Row[] = [poaRow(P)]): FakeDb {
  return createFakeDb({
    companies: [{ id: A, name: 'Approved Holder AB', legal_name: 'Approved Holder AB', org_number: '559999-9984' }],
    customers: [{ id: 'customer-a', company_id: A, full_name: 'Synthetic Alpha', personal_number: '19900101-0000' }],
    customer_sites: [{ id: 'site-a', company_id: A, customer_id: 'customer-a', street: 'Approved Street 1', postal_code: '111 22', city: 'Stockholm', facility_id: '735999000000000017' },
      { id: 'site-b', company_id: A, customer_id: 'customer-a', street: 'Approved Street 1', postal_code: '111 22', city: 'Stockholm', facility_id: null }],
    powers_of_attorney: poas,
  })
}
const text = (pdf: Buffer) => pdf.toString('latin1')
function changeRegistry(name: string, street: string) {
  Object.assign(io.db.tables.companies[0], { name, legal_name: name, org_number: '556000-0000' })
  Object.assign(io.db.tables.customer_sites[0], { street, facility_id: '735999000000000099' })
  Object.assign(io.db.tables.customers[0], { full_name: `${name} Customer` })
}
function failNextUpload() {
  const storage = io.db.client.storage
  vi.spyOn(storage, 'from').mockReturnValueOnce({ ...storage.from('customer-documents'), upload: async () => ({ data: null, error: { statusCode: '503' } }) })
}

beforeEach(() => { io.db = seed() })

describe('AVT-061: the first PDF shows the parties frozen at acceptance', () => {
  it('renders the same approved version when the registry changes before the first archive and again before a rerun', async () => {
    const reference = seed()
    io.db = reference
    const unchanged = await ensurePoaPdfArchive(scope)

    io.db = seed()
    changeRegistry('Renamed Holding AB', 'Changed Street 9')
    failNextUpload()
    await expect(ensurePoaPdfArchive(scope)).rejects.toMatchObject({ statusCode: '503' })
    changeRegistry('Second Rename AB', 'Moved Street 3')
    const rerun = await ensurePoaPdfArchive(scope)

    expect(rerun.pdf).toEqual(unchanged.pdf)
    const pdf = text(rerun.pdf)
    for (const approved of ['Approved Holder AB', '559999-9984', 'Approved Street 1', '735999000000000017', 'Synthetic Alpha']) expect(pdf).toContain(approved)
    for (const later of ['Renamed', 'Second Rename', 'Changed Street', 'Moved Street', '556000-0000', '735999000000000099']) expect(pdf).not.toContain(later)
    expect(io.db.storageUploads).toHaveLength(1)
    expect((io.db.tables.powers_of_attorney[0].metadata as Row).document_archive).toMatchObject({
      acceptance_identity: { source: 'acceptance_parties', unfrozen: [] } })
  })

  it('names a separate executing workspace and keeps the legal company as holder', async () => {
    io.db.tables.powers_of_attorney[0].evidence_payload = { ...(io.db.tables.powers_of_attorney[0].evidence_payload as Row), acceptance_parties: frozenParties({
      holder: { company_id: OWNER, name: 'Legal Owner AB', organization_number: '559999-9984' },
      executor: { company_id: A, name: 'Owner Workspace Nord', organization_number: '559999-9984' } }) }
    const pdf = text((await ensurePoaPdfArchive(scope)).pdf)
    expect(pdf).toContain('Legal Owner AB f\xf6retr\xe4der kunden')
    // PDF string syntax escapes parentheses.
    expect(pdf).toContain('Utf\xf6rs av: Owner Workspace Nord \\(org.nr 559999-9984\\)')
  })

  it.each([
    ['holder organization number', { holder: { company_id: A, name: 'Approved Holder AB', organization_number: null } }, 'fullmaktshavare'],
    ['holder name', { holder: { company_id: A, name: null, organization_number: '559999-9984' } }, 'fullmaktshavare'],
    ['facility the POA no longer points at', { facility: { site_id: 'site-other', found: true, street: 'Elsewhere 2' } }, 'anläggning'],
    ['facility that was not found when frozen', { facility: { site_id: 'site-a', found: false } }, 'anläggning'],
  ])('returns a clear uncertain status instead of rendering when the %s is not established', async (_label, override, part) => {
    io.db.tables.powers_of_attorney[0].evidence_payload = { ...(io.db.tables.powers_of_attorney[0].evidence_payload as Row), acceptance_parties: frozenParties(override as Row) }
    const before = structuredClone(io.db.tables.powers_of_attorney[0])
    const error = await ensurePoaPdfArchive(scope).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(PoaAcceptanceIdentityUncertainError)
    expect(error).toMatchObject({ code: 'poa_acceptance_identity_uncertain', uncertain: [part] })
    expect(io.db.storageUploads).toHaveLength(0)
    expect(io.db.tables.powers_of_attorney[0]).toEqual(before)
  })

  it('marks a legacy capture without a freeze instead of presenting registry data as approved', async () => {
    const evidence = { ...(io.db.tables.powers_of_attorney[0].evidence_payload as Row) }
    delete evidence.acceptance_parties
    io.db.tables.powers_of_attorney[0].evidence_payload = evidence
    const pdf = text((await ensurePoaPdfArchive(scope)).pdf)
    expect(pdf).toContain('frystes inte vid godk\xe4nnandet')
    expect((io.db.tables.powers_of_attorney[0].metadata as Row).document_archive).toMatchObject({
      acceptance_identity: { source: 'legacy_capture', unfrozen: ['customer', 'facility', 'holder', 'validity'] } })
  })

  it('uses the accepted legal bundle tenant profile for a legacy holder rather than the renamed company', async () => {
    const row = io.db.tables.powers_of_attorney[0]
    const evidence = { ...(row.evidence_payload as Row) }
    delete evidence.acceptance_parties
    row.evidence_payload = evidence
    row.fullmakt_snapshot = { ...(row.fullmakt_snapshot as Row), legal_bundle_version_id: 'bundle-a', customer: { name: 'Synthetic Alpha', identity: '19900101-0000' } }
    io.db.tables.legal_bundle_versions = [{ id: 'bundle-a', company_id: A, tenant_legal_profile_snapshot: { legal_name: 'Approved Holder AB', organization_number: '559999-9984' } }]
    changeRegistry('Renamed Holding AB', 'Changed Street 9')
    const pdf = text((await ensurePoaPdfArchive(scope)).pdf)
    expect(pdf).toContain('Approved Holder AB f\xf6retr\xe4der kunden')
    expect(pdf).not.toContain('Renamed Holding AB')
    expect((row.metadata as Row).document_archive).toMatchObject({ acceptance_identity: { unfrozen: ['facility', 'validity'] } })
  })
})

describe('AVT-062: approved validity and an unambiguous facility, without today\'s status', () => {
  it('shows the approved validity and the facility ID from the freeze', async () => {
    io.db.tables.powers_of_attorney[0].valid_to = '2026-12-31' // later shortened on the row
    const pdf = text((await ensurePoaPdfArchive(scope)).pdf)
    expect(pdf).toContain('Giltig fr\xe5n: 2026-10-01')
    expect(pdf).toContain('Sista giltighetsdag: 2027-09-30')
    expect(pdf).not.toContain('2026-12-31')
    expect(pdf).toContain('Anl\xe4ggnings-ID: 735999000000000017')
  })

  it('states an unknown facility ID and tells two facilities at one address apart', async () => {
    const second = poaRow(P2, { customer_site_id: 'site-b', site_id: 'site-b' })
    second.evidence_payload = { ...(second.evidence_payload as Row), acceptance_parties: frozenParties({
      facility: { site_id: 'site-b', found: true, facility_id: null, street: 'Approved Street 1', postal_code: '111 22', city: 'Stockholm' } }) }
    io.db = seed([poaRow(P), second])
    const first = text((await ensurePoaPdfArchive(scope)).pdf)
    const other = text((await ensurePoaPdfArchive({ ...scope, powerOfAttorneyId: P2 })).pdf)
    expect(other).toContain('Anl\xe4ggnings-ID: ok\xe4nt vid godk\xe4nnandet')
    expect(other).toContain('Anl\xe4ggningsreferens: site-b')
    expect(first).toContain('Anl\xe4ggningsreferens: site-a')
    expect(first).toContain('Approved Street 1')
    expect(other).toContain('Approved Street 1')
  })

  it('keeps today\'s status out of the bytes', async () => {
    const signed = await ensurePoaPdfArchive(scope)
    io.db = seed([poaRow(P, { status: 'revoked', revoked_at: '2026-11-01T10:00:00Z', notes: 'Revoked by the customer.' })])
    const revoked = await ensurePoaPdfArchive(scope)
    expect(revoked.pdf).toEqual(signed.pdf)
    expect(text(signed.pdf)).not.toMatch(/revoked|signed|aktiv|återkallad/i)
  })

  it('reuses an existing historic archive byte-for-byte', async () => {
    const historic = await ensurePoaPdfArchive(scope)
    io.db.storageUploads.length = 0
    changeRegistry('Renamed Holding AB', 'Changed Street 9')
    const again = await ensurePoaPdfArchive(scope)
    expect(again).toEqual(historic)
    expect(io.db.storageUploads).toHaveLength(0)
  })
})
