// r4456: PB.03, NY.53, NY.63
// Sidan, kommandona och nedladdningen för bolagets balansansvariga. Databasens egna spärrar prövas i
// r4456-registered-supply-basis.test.ts; här prövas att bolag och person alltid kommer från inloggningen.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  rpc: vi.fn(), redirect: vi.fn((path: string) => { throw Error(`redirect:${path}`) }), required: [] as unknown[],
  access: { userId: '', companyId: '' as string | null, permissions: [] as string[] }, denied: false, archive: vi.fn(), list: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: io.redirect }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => io.access.companyId }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async (requirement: unknown) => { io.required.push(requirement); if (io.denied) throw Error('denied'); return io.access },
}))
vi.mock('@/lib/ediel/production/contractOriginalSourceIntake', async original => ({
  ...await original<typeof import('@/lib/ediel/production/contractOriginalSourceIntake')>(), archiveContractOriginalSource: io.archive, listContractOriginalSources: io.list,
}))
vi.mock('@/lib/ediel/production/signedBrpDeclarationHttp', () => ({
  signedBrpHeaders: { 'Cache-Control': 'private, no-store' },
  signedBrpHttp: async (permissions: string[], work: (guard: unknown) => Promise<Response>) => { io.required.push(permissions); return work(io.access) },
}))

import CompanyBrpRegister, { companyBrpFeedback } from '@/app/admin/ediel/signed-brp-declarations/company-register'
import { registerCompanyBrpAction, reviewCompanyBrpAction, revokeCompanyBrpAction } from '@/app/admin/ediel/signed-brp-declarations/actions'
import { registerContractSourceAction } from '@/app/admin/ediel/contract-originals/actions'
import { GET } from '@/app/api/ediel/company-brp/[registrationId]/original/route'
import type { CompanyBrpRow } from '@/lib/ediel/production/brpRegister'
import { heldBasisMessage } from '@/lib/ediel/production/registeredBasisText'
import { replacedDeclaration } from '@/lib/ediel/production/registeredContractSource'
import { isSafeUserMessage } from '@/lib/http/userMessage'

const id = (n: number) => `13400000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1), registrar = id(2), reviewer = id(3), registration = id(4)
const source = Buffer.from('Syntetisk bekräftelse'), sha = createHash('sha256').update(source).digest('hex')
const write = ['communication.write', 'customers.write', 'contracts.write']
const row: CompanyBrpRow = {
  registrationId: registration, environment: 'test', gridAreaCode: 'TES', direction: 'consumption', dsoEdielId: '54321', dsoName: 'Syntetiskt nät', brpEdielId: '11111', brpName: 'Syntetisk balans',
  validFrom: '2026-01-01', validThrough: null, sourceReference: 'Avtal 1', sourceVersion: '1', sourceSha256: sha, registeredBy: registrar, registeredByName: 'Person ett', registeredAt: '2026-12-01T00:00:00Z',
  reviewedByName: null, reviewedAt: null, reviewReason: null, revokedReason: null, status: 'registered',
}
const form = (values: Record<string, string | File>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }
const registrationForm = (changes: Record<string, string | File> = {}) => form({
  environment: 'test', direction: 'consumption', gridAreaCode: 'TES', dsoEdielId: '54321', brpEdielId: '11111', validFrom: '2026-01-01', validThrough: '', sourceReference: 'Avtal 1', sourceVersion: '1',
  source: new File([source], 'avtal.txt', { type: 'text/plain' }), companyId: id(99), p_company_id: id(99), ...changes })

beforeEach(() => {
  vi.clearAllMocks()
  io.required.length = 0; io.denied = false
  io.access = { userId: registrar, companyId: company, permissions: [...write, 'ediel.source.review'] }
  io.list.mockResolvedValue([])
})

describe('sidan', () => {
  const page = (changes: Partial<Parameters<typeof CompanyBrpRegister>[0]> = {}) => renderToStaticMarkup(createElement(CompanyBrpRegister, { rows: [row], userId: reviewer, canWrite: true, canReview: true, feedback: null, ...changes }))

  it('visar granskningen för en annan person med rätt att granska', () => {
    expect(page()).toContain('>Godkänn</button>')
    expect(page()).toContain('Väntar på godkännande av en annan person')
  })
  it.each([['den som registrerade', { userId: registrar }], ['den som saknar granskningsrätt', { canReview: false }], ['en redan godkänd uppgift', { rows: [{ ...row, status: 'approved' as const }] }]])('visar inte granskningen för %s', (_name, changes) => {
    expect(page(changes)).not.toContain('>Godkänn</button>')
  })
  it('visar varken registrering eller återkallelse utan skrivrätt', () => {
    const html = page({ canWrite: false, canReview: false })
    expect(html).not.toContain('<form')
    expect(html).toContain('Syntetisk balans')
  })
  it('säger när registret inte kunde läsas i stället för att visa det som tomt', () => {
    expect(page({ rows: null })).toContain('Registret kunde inte läsas')
    expect(page({ rows: [] })).toContain('Ingen balansansvarig är registrerad.')
  })
  it('visar bara egna texter för resultatet', () => {
    expect(companyBrpFeedback({ error: 'company_brp_separate_reviewer_required' })).toMatchObject({ failed: true, text: expect.stringContaining('får inte granska') })
    expect(companyBrpFeedback({ error: '<b>egen text</b>' })?.text).not.toContain('egen text')
    expect(companyBrpFeedback({ ok: 'toString' })).toBeNull()
  })
})

describe('kommandona', () => {
  it('registrerar för inloggningens bolag och person, aldrig formulärets', async () => {
    io.rpc.mockResolvedValue({ data: { status: 'registered', registrationId: registration, sourceSha256: sha }, error: null })
    await expect(registerCompanyBrpAction(registrationForm())).rejects.toThrow('redirect:/admin/ediel/signed-brp-declarations?ok=registered#balansansvariga')
    expect(io.required).toEqual([{ allOf: write }])
    expect(io.rpc).toHaveBeenCalledExactlyOnceWith('ediel_register_company_brp_v1', { p_company_id: company, p_actor_user_id: registrar, p_registration: {
      environment: 'test', direction: 'consumption', gridAreaCode: 'TES', dsoEdielId: '54321', brpEdielId: '11111', validFrom: '2026-01-01', validThrough: null, sourceReference: 'Avtal 1', sourceVersion: '1', sourceMimeType: 'text/plain', sourceBase64: source.toString('base64') } })
  })
  it.each<[string, Record<string, string | File>, string]>([
    ['okänd riktning', { direction: 'both' }, 'company_brp_registration_invalid'], ['ogiltigt Ediel-id', { brpEdielId: '1234' }, 'company_brp_registration_invalid'],
    ['ett datum som inte finns', { validFrom: '2026-02-30' }, 'company_brp_registration_invalid'], ['sista dag före första', { validThrough: '2025-12-31' }, 'company_brp_registration_invalid'],
    ['tomt original', { source: new File([], 'tom.txt', { type: 'text/plain' }) }, 'company_brp_original_invalid'], ['en fil som inte är PDF', { source: new File([source], 'a.pdf', { type: 'application/pdf' }) }, 'company_brp_original_invalid'],
  ])('stoppar %s innan databasen anropas', async (_name, changes, code) => {
    await expect(registerCompanyBrpAction(registrationForm(changes))).rejects.toThrow(`redirect:/admin/ediel/signed-brp-declarations?error=${code}#balansansvariga`)
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it('kräver granskningsrätt för beslutet och visar databasens skäl', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'company_brp_separate_reviewer_required' } })
    await expect(reviewCompanyBrpAction(form({ registrationId: registration, sourceSha256: sha, decision: 'approve', reason: 'Kontrollerad' }))).rejects.toThrow('?error=company_brp_separate_reviewer_required')
    expect(io.required).toEqual([{ allOf: [...write, 'ediel.source.review'] }])
  })
  it('anropar inte databasen utan behörighet, i fel bolag eller med ett okänt beslut', async () => {
    io.denied = true
    await expect(revokeCompanyBrpAction(form({ registrationId: registration, reason: 'x' }))).rejects.toThrow('denied')
    io.denied = false
    await expect(reviewCompanyBrpAction(form({ registrationId: registration, sourceSha256: sha, decision: 'approved', reason: 'x' }))).rejects.toThrow('company_brp_review_invalid')
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it('döljer inte ett tekniskt fel som ett svar på uppgiften', async () => {
    io.rpc.mockResolvedValue({ data: null, error: { code: '08006', message: 'connection lost' } })
    await expect(revokeCompanyBrpAction(form({ registrationId: registration, reason: 'Avslutat' }))).rejects.toMatchObject({ message: 'connection lost' })
    expect(io.redirect).not.toHaveBeenCalled()
  })
})

describe('nedladdning av underlaget', () => {
  const get = (registrationId: string) => GET(new NextRequest(`https://ops.example.test/api/ediel/company-brp/${registrationId}/original`), { params: Promise.resolve({ registrationId }) })
  it('läser inom inloggningens bolag och lämnar ut oförändrade byte', async () => {
    io.rpc.mockResolvedValue({ data: { registrationId: registration, mimeType: 'text/plain', sha256: sha, bytesBase64: source.toString('base64') }, error: null })
    const response = await get(registration)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(source)
    expect(response.headers.get('content-disposition')).toContain('attachment')
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(io.required).toEqual([['communication.read', 'customers.read', 'contracts.read']])
    expect(io.rpc).toHaveBeenCalledExactlyOnceWith('ediel_read_company_brp_original_v1', { p_company_id: company, p_actor_user_id: registrar, p_registration_id: registration })
  })
  it('lämnar inte ut byte som inte stämmer med registreringen', async () => {
    io.rpc.mockResolvedValue({ data: { registrationId: registration, mimeType: 'text/plain', sha256: sha, bytesBase64: Buffer.from('ändrad').toString('base64') }, error: null })
    await expect(get(registration)).rejects.toThrow('company_brp_read_hash_mismatch')
  })
})

describe('uppgifter ur avtalet', () => {
  const agreement = Buffer.from('%PDF-1.4 syntetiskt avtal')
  const contractForm = (values: Record<string, string>) => form({ contractId: id(6), environment: 'test', sourceReference: 'Punkt 3', sourceVersion: '1', agreement: new File([agreement], 'avtal.pdf', { type: 'application/pdf' }), ...values })
  const packet = () => JSON.parse(Buffer.from(io.archive.mock.calls[0][0].sourceBase64, 'base64').toString())

  it('mätmetoden binds till avtalets PDF och skickas utan kvitto', async () => {
    io.archive.mockResolvedValue({ artifactId: id(7) })
    await expect(registerContractSourceAction(contractForm({ kind: 'contract_requested_method', requestedMethod: 'Z04' }))).rejects.toThrow(`artifactId=${id(7)}`)
    expect(io.archive).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ contractId: id(6), environment: 'test', kind: 'contract_requested_method', issuerKeyId: null, representationId: null, signatureHex: null }))
    expect(packet()).toEqual({ format: 'ediel_contract_registered_source_v1', kind: 'contract_requested_method', environment: 'test', contractId: id(6), agreementHash: createHash('sha256').update(agreement).digest('hex'),
      claims: { previousDeclarationId: null, requestedMethod: 'Z04', sourceReference: 'Punkt 3', sourceVersion: '1' } })
  })
  it('okänd mätmetod och saknade kunduppgifter stoppas', async () => {
    await expect(registerContractSourceAction(contractForm({ kind: 'contract_requested_method', requestedMethod: 'Z02' }))).rejects.toThrow('error=registered_contract_input_invalid')
    await expect(registerContractSourceAction(contractForm({ kind: 'masterdata_declaration', identityType: 'person', identity: '199001011234', name: 'Syntetisk Kund', street: '', postalCode: '12345', city: 'Provstad', country: 'SE', validFrom: '2027-01-01' }))).rejects.toThrow('error=registered_contract_input_invalid')
    expect(io.archive).not.toHaveBeenCalled()
  })
  it('säger att balansansvarig behövs först när nätägaren inte är styrkt', async () => {
    io.archive.mockRejectedValue({ message: 'contract_intake_current_company_network_source_required' })
    await expect(registerContractSourceAction(contractForm({ kind: 'contract_requested_method', requestedMethod: 'Z04' }))).rejects.toThrow('error=contract_intake_current_company_network_source_required')
  })
  it('en ny version ersätter bara den enda gällande uppgiften', () => {
    const item = (sourceId: string, previousDeclarationId: string | null, changes = {}) => ({ kind: 'contract_requested_method' as const, environment: 'test' as const, status: 'authorized' as const, sourceId, claims: { previousDeclarationId }, ...changes })
    expect(replacedDeclaration([item('b', 'a'), item('a', null)], 'test')).toBe('b')
    expect(replacedDeclaration([item('b', null), item('a', null)], 'test')).toBeNull()
    expect(replacedDeclaration([item('a', null)], 'production')).toBeNull()
  })
})

it('skälet kan visas för handläggaren och inleds med koden', () => {
  const message = heldBasisMessage('prodat_new_agreement_brp_held', ['registered_brp_wrong_direction', 'okänd_kod'])
  expect(message).toBe('prodat_new_agreement_brp_held:registered_brp_wrong_direction,okänd_kod Den godkända balansansvariga gäller den andra riktningen. Förbrukning och produktion registreras var för sig.')
  expect(isSafeUserMessage(message)).toBe(true)
})
