// Lag 2005:59 2 kap. 4 §: villkor.pdf, the full text of the terms a contract was signed on.
// The real reader, renderer and both download routes over a two-company in-memory Data API.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FakeRead, Row } from './helpers/twoTenantTableFake'
import type { CustomerPortalContext } from '@/lib/customer-portal/types'

const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>, log: [] as FakeRead[], context: null as unknown as CustomerPortalContext,
  guard: { userId: 'staff-a', companyId: '', isPlatformAdmin: false }, required: [] as string[][],
  asked: [] as Row[], protection: 'none' as 'none' | 'allowed' | 'denied',
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { twoTenantFrom } = await import('./helpers/twoTenantTableFake')
  return { supabaseService: { from: twoTenantFrom(() => io.tables, io.log) } }
})
vi.mock('@/lib/customer-portal/db', () => ({ getCustomerPortalContext: async () => io.context }))
vi.mock('@/lib/admin/apiGuards', () => ({
  requireAdminApiAccess: async (permissions: string[]) => { io.required.push(permissions); return { guard: io.guard } },
  jsonError: (message: string, status: number) => Response.json({ error: message }, { status }),
  apiErrorResponse: (_error: unknown, status: number) => Response.json({ error: 'nekad' }, { status }),
}))
vi.mock('@/lib/tenant/entityGuards', () => ({
  loadCustomerTenantContext: async (customerId: string, guard: { companyId: string }) => {
    const customer = io.tables.customers.find((row) => row.id === customerId)
    if (!customer || customer.company_id !== guard.companyId) throw new Error('nekad')
    return { customer, companyId: customer.company_id }
  },
}))
vi.mock('@/lib/customers/protectedIdentity', () => ({
  RESTRICTED_CUSTOMER_MESSAGE: 'Kunden hanteras av behörig handläggare.',
  protectedCustomerAccess: async (input: Row) => { io.asked.push(input); return io.protection },
}))

import { GET as staffDownload } from '@/app/api/admin/customers/[customerId]/contracts/[contractId]/terms/route'
import { GET as portalDownload } from '@/app/portal/avtal/[contractId]/villkor/route'
import { listContractsWithTerms, renderSignedContractTerms, termsAttachmentNote } from '@/lib/customer-contracts/frozenContractTerms'
import { listUndeliveredContractMail } from '@/lib/customer-contracts/confirmationDelivery'
import { acceptances, legalVersion, recordedVersions, termSha } from './helpers/contractTermsFixture'
import { embeddedPdfText } from './helpers/pdfText'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uuid(1), companyB = uuid(2), customerA = uuid(11), customerB = uuid(21), contractA = uuid(101), contractB = uuid(201)
const text = (bytes: Buffer) => embeddedPdfText(bytes).join(' ').replace(/\s+/g, ' ')
const contractRow = (id: string) => io.tables.customer_contracts.find((row) => row.id === id)!
const documentRow = (id: string) => io.tables.legal_bundle_version_documents.find((row) => row.id === id)!
const terms = (overrides: Partial<Parameters<typeof renderSignedContractTerms>[0]> = {}) =>
  renderSignedContractTerms({ companyId: companyA, contractId: contractA, customerIds: [customerA], ...overrides })

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  Object.assign(io, { log: [], asked: [], required: [], protection: 'none', guard: { userId: 'staff-a', companyId: companyA, isPlatformAdmin: false } })
  io.context = { companyId: companyA, customerIds: [customerA] } as unknown as CustomerPortalContext
  const a = legalVersion('bundle-a', companyA, 'A'), b = legalVersion('bundle-b', companyB, 'B')
  const contract = (id: string, companyId: string, customerId: string, number: string, version: typeof a) => ({
    id, company_id: companyId, customer_id: customerId, contract_number: number, contract_name: 'Rörligt elavtal', signed_at: '2026-12-05T10:00:00Z',
    withdrawal_deadline_at: '2026-12-21T22:59:59Z', legal_bundle_version_id: version.bundle.id,
    signature_snapshot: { schema: 'gridex_online_contract_signature_v2', legal_bundle_version_id: version.bundle.id,
      legal_versions: recordedVersions(version.documents), power_of_attorney_snapshot: { power_of_attorney_id: 'poa' } },
  })
  io.tables = {
    companies: [{ id: companyA, name: 'Elbolaget A' }, { id: companyB, name: 'Elbolaget B' }],
    customers: [{ id: customerA, company_id: companyA, customer_type: 'private', org_number: null }, { id: customerB, company_id: companyB, customer_type: 'private', org_number: null }],
    customer_contracts: [contract(contractA, companyA, customerA, 'AVT-A1', a), contract(contractB, companyB, customerB, 'AVT-B1', b)],
    legal_bundle_versions: [a.bundle, b.bundle],
    legal_bundle_version_documents: [...a.documents, ...b.documents],
    customer_legal_acceptances: [...acceptances(companyA, customerA, contractA, a.documents), ...acceptances(companyB, customerB, contractB, b.documents)],
    customer_contract_confirmation_deliveries: [],
  }
})

describe('villkor.pdf', () => {
  it('has the full text of every document, in the locked version, for this contract', async () => {
    const file = await terms()
    expect(file.filename).toBe('villkor.pdf')
    const shown = text(file.bytes)
    for (const part of ['AVT-A1', '2026-12-05', 'Elbolaget A AB', 'Allmänna villkor A', 'Version: 3', 'Villkorstext A rad ett.', 'inom trettio dagar A',
      'Så behandlar vi dina uppgifter A.', 'Fullmaktstext A.', 'inom fjorton dagar A']) expect(shown).toContain(part)
    // The form is in the mail about the right of withdrawal, not twice.
    expect(shown).not.toContain('Fyll i och skicka in blanketten')
    expect(shown).toContain('angerratt-och-angerblankett.pdf')
    expect(shown).not.toContain('Du lämnade inte den här fullmakten')
  })

  it('the same contract gives the same bytes, also after a newer version of the terms', async () => {
    const before = await terms()
    const newer = legalVersion('bundle-a2', companyA, 'NY')
    io.tables.legal_bundle_versions.push(newer.bundle)
    io.tables.legal_bundle_version_documents.push(...newer.documents)
    const after = await terms()
    expect(after.bytes.equals(before.bytes)).toBe(true)
  })

  it('an uploaded agreement has no mail of its own about withdrawal, so the form is in the file', async () => {
    Object.assign(contractRow(contractA).signature_snapshot as Row, { schema: 'gridex_imported_signed_contract_v1' })
    expect(text((await terms()).bytes)).toContain('Fyll i och skicka in blanketten A.')
  })

  it('an AB gets every term but no withdrawal texts; a sole trader gets them', async () => {
    contractRow(contractA).withdrawal_deadline_at = null
    Object.assign(io.tables.customers[0], { customer_type: 'business', org_number: '556016-0680' })
    const ab = text((await terms()).bytes)
    expect(ab).toContain('Villkorstext A rad ett.')
    expect(ab).not.toMatch(/[Åå]nger|ångra/)
    Object.assign(io.tables.customers[0], { org_number: '19811218-9876' })
    expect(text((await terms()).bytes)).toContain('inom fjorton dagar A')
  })

  it('says when the shown fullmakt was not given', async () => {
    Object.assign(contractRow(contractA).signature_snapshot as Row, { power_of_attorney_snapshot: {} })
    expect(text((await terms()).bytes)).toContain('Du lämnade inte den här fullmakten')
  })

  it.each([
    ['a changed text', () => { documentRow('bundle-a-terms').rendered_body = 'Ändrad text' }, 'terms_hash_mismatch'],
    ['a text and checksum changed after signing', () => { Object.assign(documentRow('bundle-a-terms'), { rendered_body: 'Ny', content_sha256: termSha('Allmänna villkor A', 'Ny') }) }, 'terms_hash_mismatch'],
    ['another accepted checksum', () => { io.tables.customer_legal_acceptances[0].legal_document_sha256 = 'f'.repeat(64) }, 'terms_hash_mismatch'],
    ['a contract moved to a newer version', () => {
      const newer = legalVersion('bundle-a2', companyA, 'NY')
      io.tables.legal_bundle_versions.push(newer.bundle); io.tables.legal_bundle_version_documents.push(...newer.documents)
      contractRow(contractA).legal_bundle_version_id = 'bundle-a2'
    }, 'terms_hash_mismatch'],
    ['an unknown checksum format', () => { io.tables.legal_bundle_versions[0].rendered_snapshot = { schema: 'okänt' } }, 'terms_hash_mismatch'],
    ['a missing document', () => { io.tables.legal_bundle_version_documents.splice(1, 1) }, 'terms_incomplete'],
    ['an empty text', () => { documentRow('bundle-a-terms').rendered_body = ' ' }, 'terms_incomplete'],
    ['an unfilled value', () => { documentRow('bundle-a-terms').unresolved_variables = ['bolagsnamn'] }, 'terms_incomplete'],
    ['no locked version', () => { contractRow(contractA).legal_bundle_version_id = null }, 'terms_missing'],
    ['another company\'s version', () => { Object.assign(contractRow(contractA), { legal_bundle_version_id: 'bundle-b', signature_snapshot: {} }) }, 'terms_missing'],
    ['an unsigned contract', () => { contractRow(contractA).signed_at = null }, 'contract_not_found'],
  ])('is refused, never shortened: %s', async (_name, change, code) => {
    change()
    await expect(terms()).rejects.toMatchObject({ code })
  })

  it('never crosses companies or customers', async () => {
    await expect(terms({ contractId: contractB })).rejects.toMatchObject({ code: 'contract_not_found' })
    await expect(terms({ customerIds: [customerB] })).rejects.toMatchObject({ code: 'contract_not_found' })
    await expect(terms({ customerIds: [] })).rejects.toMatchObject({ code: 'contract_not_found' })
    const b = text((await terms({ companyId: companyB, contractId: contractB, customerIds: [customerB] })).bytes)
    expect(b).toContain('Villkorstext B')
    expect(b).not.toMatch(/Villkorstext A|AVT-A1/)
  })

  it('the note names exactly the attached files', () => {
    expect(termsAttachmentNote('Ditt signerade avtal bifogas som PDF.', [{ filename: 'avtal-1.pdf' }, { filename: 'fullmakt.pdf' }, { filename: 'villkor.pdf' }]))
      .toBe('Ditt signerade avtal bifogas som PDF. Villkoren i sin helhet finns i villkor.pdf. Bifogade filer: avtal-1.pdf, fullmakt.pdf och villkor.pdf.')
  })
})

describe('Mina sidor', () => {
  const download = (contractId: string) => portalDownload(new Request('https://portal.example.test/'), { params: Promise.resolve({ contractId }) })

  it('serves the same file for the customer\'s own contract only', async () => {
    const response = await download(contractA)
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer()).equals((await terms()).bytes)).toBe(true)
    expect(Object.fromEntries(response.headers)).toMatchObject({ 'content-disposition': 'attachment; filename="villkor.pdf"', 'cache-control': 'private, no-store, max-age=0', 'referrer-policy': 'no-referrer' })
    expect((await download(contractB)).status).toBe(404)
    expect((await download('x')).status).toBe(404)
  })

  it('does not serve texts that fail the check', async () => {
    documentRow('bundle-a-terms').rendered_body = 'Ändrad text'
    const response = await download(contractA)
    expect(response.status).toBe(409)
    expect(await response.text()).toContain('Kontakta kundservice')
  })

  it('lists only signed contracts with terms, in the own company', async () => {
    expect([...await listContractsWithTerms(companyA, [customerA], [contractA, contractB])]).toEqual([contractA])
    contractRow(contractA).legal_bundle_version_id = null
    expect([...await listContractsWithTerms(companyA, [customerA], [contractA])]).toEqual([])
  })
})

describe('kundkortet', () => {
  const download = (customerId = customerA, contractId = contractA) =>
    staffDownload(new Request('https://ops.example.test/'), { params: Promise.resolve({ customerId, contractId }) })

  it('serves the file with the same permissions as the signed agreement and asks the protected-customer check', async () => {
    const response = await download()
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer()).equals((await terms()).bytes)).toBe(true)
    expect(io.required).toEqual([['documents.read', 'customers.read']])
    expect(io.asked).toEqual([{ companyId: companyA, actorUserId: 'staff-a', customerId: customerA, subject: 'document' }])
  })

  it('a protected customer without the permission is refused before any text is read', async () => {
    io.protection = 'denied'
    const response = await download()
    expect(response.status).toBe(403)
    expect(io.log).toEqual([])
  })

  it('another company\'s customer or contract is refused; a failed check says what is wrong', async () => {
    expect((await download(customerB, contractB)).status).toBe(403)
    expect((await download(customerA, contractB)).status).toBe(404)
    documentRow('bundle-a-terms').rendered_body = 'Ändrad text'
    const response = await download()
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('kontrollsumma') })
  })
})

describe('mejl som inte gick iväg syns för personalen', () => {
  it('names the mails and the reason, per contract in the own company', async () => {
    io.tables.customer_contract_confirmation_deliveries = [
      { id: 'd1', company_id: companyA, customer_contract_id: contractA, state: 'failed', last_error: 'signed_contract_package_queue_failed: contract_terms_incomplete' },
      { id: 'd2', company_id: companyB, customer_contract_id: contractB, state: 'pending', last_error: 'signed_contract_cooling_off_queue_failed' },
    ]
    const shown = await listUndeliveredContractMail(companyA, [contractA, contractB])
    expect([...shown.keys()]).toEqual([contractA])
    expect(shown.get(contractA)).toContain('avtalet med villkoren')
    expect(shown.get(contractA)).toContain('inte ifyllda')
    expect(shown.get(contractA)).toContain('Skicka kopia till kunden')
    expect((await listUndeliveredContractMail(companyB, [contractB])).get(contractB)).toMatch(/ångerinformationen.*försöker igen/)
  })
  it('a website application whose mails stopped shows the mail, the reason and what to do, in the own company', async () => {
    io.tables.website_customer_applications = [{ id: 'app-a', company_id: companyA, contract_id: contractA }, { id: 'app-b', company_id: companyB, contract_id: contractB }]
    const job = (id: string, companyId: string, application: string, status: string, last_error: string | null) =>
      ({ id, company_id: companyId, job_type: 'customer_application_continuation', 'payload->>application_id': application, application_id: application, status, last_error })
    io.tables.customer_operation_jobs = [
      job('j1', companyA, 'app-a', 'failed', 'initial_customer_communication_failed:contract.package_sent(contract_terms_incomplete)'),
      job('j2', companyB, 'app-b', 'queued', 'initial_customer_communication_failed:contract.package_sent(contract_contract_not_found)'),
    ]
    const shown = await listUndeliveredContractMail(companyA, [contractA, contractB])
    expect([...shown.keys()]).toEqual([contractA])
    expect(shown.get(contractA)).toMatch(/avtalet med villkoren.*inte ifyllda.*under bolagets juridiska texter.*försöker inte igen.*på ansökan/)
    expect(shown.get(contractA)).not.toMatch(/contract[._]|initial_/)
    expect((await listUndeliveredContractMail(companyB, [contractB])).get(contractB)).toMatch(/Avtalet hittades inte.*försöker igen/)
    // Another stop, or a run that has started again, is not about the mails.
    io.tables.customer_operation_jobs = [job('j1', companyA, 'app-a', 'failed', 'fetch failed')]
    expect((await listUndeliveredContractMail(companyA, [contractA])).size).toBe(0)
    io.tables.customer_operation_jobs = [job('j1', companyA, 'app-a', 'queued', null)]
    expect((await listUndeliveredContractMail(companyA, [contractA])).size).toBe(0)
  })
})
