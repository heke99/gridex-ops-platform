// r4456: PB.03, NY.47, NY.53, NY.63
// Sidan, kommandona och nedladdningen för bolagets balansansvariga. Databasens egna spärrar prövas i
// r4456-registered-supply-basis.test.ts; här prövas att bolag och person alltid kommer från inloggningen.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  rpc: vi.fn(), redirect: vi.fn((path: string) => { throw Error(`redirect:${path}`) }), required: [] as unknown[],
  access: { userId: '', companyId: '' as string | null, permissions: [] as string[] }, denied: false, operational: null as string | null, archive: vi.fn(), list: vi.fn(), read: vi.fn(), review: vi.fn(), revoke: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: io.redirect }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => io.operational ?? io.access.companyId }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async (requirement: unknown) => { io.required.push(requirement); if (io.denied) throw Error('denied'); return io.access },
  requireAdminPageAccess: async () => io.access, isPlatformAdminContext: () => false,
}))
vi.mock('@/lib/ediel/production/contractOriginalSourceIntake', async original => ({
  ...await original<typeof import('@/lib/ediel/production/contractOriginalSourceIntake')>(), archiveContractOriginalSource: io.archive, listContractOriginalSources: io.list,
  readContractOriginalSource: io.read, reviewContractOriginalSource: io.review, revokeCustomerMasterdataSource: io.revoke,
}))
vi.mock('@/lib/ediel/production/signedBrpDeclarationHttp', () => ({
  signedBrpHeaders: { 'Cache-Control': 'private, no-store' },
  signedBrpHttp: async (permissions: string[], work: (guard: unknown) => Promise<Response>) => { io.required.push(permissions); return work(io.access) },
}))

import CompanyBrpRegister, { companyBrpFeedback } from '@/app/admin/ediel/signed-brp-declarations/company-register'
import { registerCompanyBrpAction, reviewCompanyBrpAction, revokeCompanyBrpAction } from '@/app/admin/ediel/signed-brp-declarations/actions'
import { registerContractSourceAction, reviewContractOriginalAction, revokeCustomerMasterdataAction } from '@/app/admin/ediel/contract-originals/actions'
import ContractOriginalPage from '@/app/admin/ediel/contract-originals/page'
import RescissionReviewForm, { rescissionReviewBody } from '@/app/admin/ediel/supply-rescission-sources/review-form'
import { GET } from '@/app/api/ediel/company-brp/[registrationId]/original/route'
import { prepareQualifiedBrpSource } from '@/lib/ediel/production/brpFieldSource'
import type { CompanyBrpRow } from '@/lib/ediel/production/brpRegister'
import { heldBasisMessage, registeredBasisText } from '@/lib/ediel/production/registeredBasisText'
import { replacedDeclaration } from '@/lib/ediel/production/registeredContractSource'
import { supplyRescissionReview } from '@/lib/ediel/production/supplyRescissionHttp'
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
  io.required.length = 0; io.denied = false; io.operational = null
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
    ['okänd riktning', { direction: 'sidledes' }, 'company_brp_registration_invalid'], ['ogiltigt Ediel-id', { brpEdielId: '1234' }, 'company_brp_registration_invalid'],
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
  it('stoppar när bolaget i inloggningen inte är bolaget man arbetar i', async () => {
    io.operational = id(99)
    await expect(registerCompanyBrpAction(registrationForm())).rejects.toThrow('Välj rätt bolag för åtgärden.')
    await expect(reviewCompanyBrpAction(form({ registrationId: registration, sourceSha256: sha, decision: 'approve', reason: 'x' }))).rejects.toThrow('Välj rätt bolag för åtgärden.')
    await expect(revokeCompanyBrpAction(form({ registrationId: registration, reason: 'x' }))).rejects.toThrow('Välj rätt bolag för åtgärden.')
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

  it('NY.41 registrerar namn och en gles adress före granskning', async () => {
    io.archive.mockResolvedValue({ artifactId: id(7) })
    await expect(registerContractSourceAction(contractForm({ kind: 'masterdata_declaration', identityType: 'person',
      identity: 'REDACTED_NUMBER', name: 'Kund', firstName: 'Test', street: '', box: 'Box 123', careOf: 'c/o Test',
      postalCode: '12345', city: 'Provstad', country: 'SE', validFrom: '2027-01-01' }))).rejects.toThrow(`artifactId=${id(7)}`)
    expect(packet().claims.endUserMasterdata).toMatchObject({ nameParts: ['Kund','Test'], streetParts: ['','Box 123','c/o Test'] })
  })

  it('mätmetoden binds till avtalets PDF och skickas utan kvitto', async () => {
    io.archive.mockResolvedValue({ artifactId: id(7) })
    await expect(registerContractSourceAction(contractForm({ kind: 'contract_requested_method', requestedMethod: 'Z04' }))).rejects.toThrow(`artifactId=${id(7)}`)
    expect(io.archive).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ contractId: id(6), environment: 'test', kind: 'contract_requested_method', issuerKeyId: null, representationId: null, signatureHex: null }))
    expect(packet()).toEqual({ format: 'ediel_contract_registered_source_v1', kind: 'contract_requested_method', environment: 'test', contractId: id(6), agreementHash: createHash('sha256').update(agreement).digest('hex'),
      claims: { previousDeclarationId: null, requestedMethod: 'Z04', sourceReference: 'Punkt 3', sourceVersion: '1' } })
  })
  it('okänd mätmetod och saknade kunduppgifter stoppas', async () => {
    await expect(registerContractSourceAction(contractForm({ kind: 'contract_requested_method', requestedMethod: 'Z02' }))).rejects.toThrow('error=registered_contract_input_invalid')
    await expect(registerContractSourceAction(contractForm({ kind: 'masterdata_declaration', identityType: 'person', identity: 'REDACTED_NUMBER', name: 'Syntetisk Kund', street: '', postalCode: '12345', city: 'Provstad', country: 'SE', validFrom: '2027-01-01' }))).rejects.toThrow('error=registered_contract_input_invalid')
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

describe('balansansvarig för ett avtal', () => {
  const scope = { companyId: company, contractId: id(6), actorUserId: registrar, environment: 'test' as const, customerId: id(10), siteId: id(11), meteringPointId: id(12), at: '2027-01-01T00:00:00+01:00', supplyPeriodId: null }
  const basis = { ...scope, status: 'authorized', sourceKind: 'registered_company_brp', brpEdielId: '11111', pointId: '735999888000000017', identityAgency: '9', legalActorId: id(13), legalSenderId: '40001', legalReceiverId: '54321', gridArea: 'TES', registryGroundId: id(14), direction: 'consumption' }
  it('godtas bara för det avtal som efterfrågas', async () => {
    io.rpc.mockResolvedValue({ data: basis, error: null })
    expect(await prepareQualifiedBrpSource(scope)).toMatchObject({ status: 'authorized', brpEdielId: '11111' })
    for (const contractId of [id(7), null, undefined]) {
      io.rpc.mockResolvedValue({ data: { ...basis, contractId }, error: null })
      await expect(prepareQualifiedBrpSource(scope)).rejects.toThrow('brp_field_source_scope_invalid')
    }
  })
})

describe('sidan för avtalsoriginal', () => {
  const item = { status: 'archived', artifactId: id(7), kind: 'masterdata_declaration', contractId: id(6), environment: 'test', sourceId: null, sourceHash: sha, agreementHash: sha, claimsHash: sha, nativeScope: {}, claims: {}, submittedBy: registrar, capturedAt: '2026-12-22T00:00:00Z', missing: ['independent_current_source_review'] }
  const page = async (changes: Record<string, unknown>, query: Record<string, string> = {}) => {
    io.read.mockResolvedValue({ ...item, ...changes })
    io.list.mockResolvedValue([{ ...item, ...changes }])
    return renderToStaticMarkup(await ContractOriginalPage({ searchParams: Promise.resolve({ artifactId: id(7), contractId: id(6), ...query }) }))
  }
  it('visar granskningen för en annan person men inte för den som själv lämnade uppgiften', async () => {
    const own = await page({})
    expect(own).not.toContain('Registrera oberoende granskning')
    expect(own).toContain('En annan behörig person måste granska den.')
    io.access = { ...io.access, userId: reviewer }
    expect(await page({})).toContain('Registrera oberoende granskning')
  })
  it('visar läge och det som återstår på svenska, aldrig databasens koder', async () => {
    const codes = ['independent_source_review_held', 'current_exact_signed_contract_actor_network_scope', 'current_authentic_issuer_receipt_and_legal_representation', 'exact_signed_native_domain_claims', 'current_exact_native_domain_relation', 'current_qualified_contract_original', 'okänd_kod']
    const html = await page({ status: 'held', missing: codes })
    for (const code of [...codes, '· held']) expect(html).not.toContain(code)
    expect(html).toContain('Behöver kompletteras')
    expect(html).toContain('Kontrollera om en godkänd uppgift redan gäller för samma tid.')
    expect(html).toContain('Underlaget behöver kompletteras.')
    expect(await page({ status: 'rejected' })).toContain('· Avvisad')
  })

  const decision = (changes: Record<string, string> = {}) => form({ artifactId: id(7), sourceHash: sha, agreementHash: sha, claimsHash: sha, decision: 'approve', reason: 'Kontrollerad', ...changes })
  it('tillåter egen kontroll av registrerad PDF men aldrig av utgivarens underlag eller vid tidigare avvikelse',async()=>{
    for(const kind of ['masterdata_declaration','contract_requested_method']){
      const own=await page({registeredFromContract:true,kind})
      expect(own).toContain('Verifiera mot originalet')
      expect(own).toContain('name="attest"')
      expect(own).not.toContain('En annan behörig person måste granska uppgiften.')
    }
    for(const change of [{kind:'metering_method_event'},{status:'held'},{status:'rejected'},{registeredFromContract:'true'}]){
      expect(await page({registeredFromContract:true,...change})).not.toContain('Verifiera mot originalet')
    }
    io.access.permissions=[...write]
    expect(await page({registeredFromContract:true})).not.toContain('Verifiera mot originalet')
  })
  it('binder en aktiv kontroll till båda originalen, uppgifterna och motiveringen',async()=>{
    io.review.mockResolvedValue({status:'authorized',artifactId:id(7)})
    await expect(reviewContractOriginalAction(decision({attest:'checked'}))).rejects.toThrow('redirect:')
    expect(io.review).toHaveBeenCalledWith({artifactId:id(7),sourceHash:sha,claimsHash:sha,agreementHash:sha,decision:'approve',reason:'Kontrollerat mot signerat original. Kontrollerad'})
    const invalid:Record<string,string>[]=[{attest:'off'},{attest:'checked',decision:'hold'},{reason:'Kontrollerat mot signerat original. X'}]
    for(const bad of invalid){
      await expect(reviewContractOriginalAction(decision(bad))).rejects.toThrow('contract_original_review_invalid')
    }
    expect(io.review).toHaveBeenCalledTimes(1)
    expect(await page({},{error:'contract_check_dispute'})).toContain('Inget Z03 får skickas')
  })
  it.each([['contract_intake_independent_exact_hash_bound_review_required', 'Den som registrerade uppgiften får inte granska den.'], ['contract_intake_current_company_network_source_required', 'Nätägaren är inte styrkt']])('visar varför granskningen stoppades: %s', async (code, text) => {
    io.review.mockRejectedValue({ message: code })
    await expect(reviewContractOriginalAction(decision())).rejects.toThrow(`redirect:/admin/ediel/contract-originals?artifactId=${id(7)}&error=${code}`)
    expect(await page({}, { error: code })).toContain(text)
  })
  it('går tillbaka till uppgiften efter ett beslut och döljer inte ett tekniskt fel', async () => {
    io.review.mockResolvedValue({ status: 'held', artifactId: id(7), missing: [] })
    await expect(reviewContractOriginalAction(decision())).rejects.toThrow(new Error(`redirect:/admin/ediel/contract-originals?artifactId=${id(7)}`))
    io.redirect.mockClear()
    io.review.mockRejectedValue({ message: 'connection lost' })
    await expect(reviewContractOriginalAction(decision())).rejects.toMatchObject({ message: 'connection lost' })
    expect(io.redirect).not.toHaveBeenCalled()
  })
})

describe('återkallelse av kunduppgifter', () => {
  const item = { status: 'authorized', artifactId: id(7), kind: 'masterdata_declaration', contractId: id(6), environment: 'test', sourceId: id(8), sourceHash: sha, agreementHash: sha, claimsHash: sha, nativeScope: {}, claims: {}, submittedBy: registrar, capturedAt: '2026-12-22T00:00:00Z', missing: [], replacedFrom: null }
  const page = async (changes: Record<string, unknown> = {}) => {
    io.read.mockResolvedValue({ ...item, ...changes })
    io.list.mockResolvedValue([])
    return renderToStaticMarkup(await ContractOriginalPage({ searchParams: Promise.resolve({ artifactId: id(7), contractId: id(6) }) }))
  }
  const FORM = 'Återkalla kunduppgifterna'
  it('erbjuds för en godkänd eller ogranskad uppgift, inte för en återkallad, en avvisad eller en annan sorts uppgift', async () => {
    expect(await page()).toContain(FORM)
    expect(await page({ status: 'archived' })).toContain(FORM)
    for (const changes of [{ status: 'revoked' }, { status: 'rejected' }, { kind: 'contract_requested_method' }]) expect(await page(changes)).not.toContain(FORM)
    io.access = { ...io.access, userId: reviewer }
    const revoked = await page({ status: 'revoked' })
    expect(revoked).toContain('· Återkallad')
    expect(revoked).not.toContain('Registrera oberoende granskning')
  })
  it('sidan visar från vilken dag en nyare version tar över, i marknadens tid', async () => {
    expect(await page({ replacedFrom: '2026-12-31T23:00:00+00:00' })).toContain('Ersätts av en senare godkänd version från och med 2027-01-01.')
    expect(await page()).not.toContain('Ersätts av')
  })
  it('sidan visar att uppgiften slutar gälla när en senare version är återkallad, utan att lova en ersättning', async () => {
    const text = await page({ stoppedFrom: '2026-12-31T23:00:00+00:00' })
    expect(text).toContain('Gäller inte från och med 2027-01-01: en senare version är återkallad.')
    expect(text).not.toContain('Ersätts av')
    expect(await page()).not.toContain('Gäller inte från')
    expect(await page({ status: 'revoked', stoppedFrom: '2026-12-31T23:00:00+00:00' })).not.toContain('Gäller inte från')
  })
  it('skickar uppgiften och skälet och går tillbaka till uppgiften', async () => {
    io.revoke.mockResolvedValue({ status: 'revoked', artifactId: id(7) })
    await expect(revokeCustomerMasterdataAction(form({ artifactId: id(7), reason: ' Fel adress ', companyId: id(99) }))).rejects.toThrow(new Error(`redirect:/admin/ediel/contract-originals?artifactId=${id(7)}`))
    expect(io.revoke).toHaveBeenCalledExactlyOnceWith({ artifactId: id(7), reason: 'Fel adress' })
  })
  it('visar varför den stoppades men döljer inte ett tekniskt fel', async () => {
    io.revoke.mockRejectedValue({ message: 'contract_intake_already_revoked' })
    await expect(revokeCustomerMasterdataAction(form({ artifactId: id(7), reason: 'Fel' }))).rejects.toThrow('error=contract_intake_already_revoked')
    io.revoke.mockRejectedValue({ message: 'connection lost' })
    await expect(revokeCustomerMasterdataAction(form({ artifactId: id(7), reason: 'Fel' }))).rejects.toMatchObject({ message: 'connection lost' })
  })
})

describe('granskningen av ett hävningsunderlag', () => {
  const artifact = { sourceHash: sha, scopeHash: sha, mimeType: 'application/pdf', submittedBy: registrar, registeredBasis: { termination: { registeredBy: id(20) } } }
  const render = (changes: Partial<typeof artifact> = {}, userId = reviewer) => renderToStaticMarkup(createElement(RescissionReviewForm, { artifact: { ...artifact, ...changes }, userId, busy: false, onSubmit: () => undefined }))
  it('erbjuder intyget bara för en PDF', () => {
    expect(render()).toContain('intygar att utdraget står ordagrant på den angivna sidan')
    expect(render()).toContain('Kontrollera det därför alltid själv.')
    expect(render({ mimeType: 'text/plain' })).toContain('Registrera granskning')
    expect(render({ mimeType: 'text/plain' })).not.toContain('intygar')
  })
  it('visas inte för den som lämnade in originalet eller registrerade uppsägningen', () => {
    for (const userId of [registrar, id(20)]) {
      expect(render({}, userId)).not.toContain('<form')
      expect(render({}, userId)).toContain('En annan behörig person måste granska')
    }
  })
  const values = { decision: 'approve', reason: 'Kontrollerad', quote: 'Avtalet hävs.', locator: 'Första stycket', attestedPage: '' }
  it('skickar intyget bara när både sidan och kryssrutan är ifyllda', () => {
    const plain = { sourceHash: sha, scopeHash: sha, decision: 'approve', reason: 'Kontrollerad', sourceClauseQuote: 'Avtalet hävs.', sourceClauseLocator: 'Första stycket' }
    expect(rescissionReviewBody(form(values), artifact)).toEqual(plain)
    const attested = rescissionReviewBody(form({ ...values, attestedPage: '3', attested: 'yes' }), artifact)
    expect(attested).toEqual({ ...plain, sourceClauseAttestation: { page: 3, confirmed: true } })
    expect(supplyRescissionReview.parse(attested)).toEqual(attested)
    expect(() => rescissionReviewBody(form({ ...values, attestedPage: '3' }), artifact)).toThrow('Ange sidan och kryssa i intyget')
    expect(() => rescissionReviewBody(form({ ...values, attested: 'yes' }), artifact)).toThrow('Ange sidan och kryssa i intyget')
    expect(() => rescissionReviewBody(form({ ...values, attestedPage: '0', attested: 'yes' }), artifact)).toThrow('heltal')
  })
  it.each([{ page: 0, confirmed: true }, { page: 1.5, confirmed: true }, { page: 2, confirmed: false }, { page: 2 }, { confirmed: true }, { page: 2, confirmed: true, by: 'annan' }])('servern tar inte emot intyget %o', sourceClauseAttestation => {
    expect(supplyRescissionReview.safeParse({ ...rescissionReviewBody(form(values), artifact), sourceClauseAttestation }).success).toBe(false)
  })
})

it.each([
  ['registered_rescission_end_day_missing', 'saknar sista leveransdag. Rätta den registrerade uppsägningen'], ['registered_rescission_clause_attestation_required', 'intyga på vilken sida'], ['registered_rescission_termination_missing', '"Leverantören sade upp uttagsavtalet"'],
  ['actual_original_legal_source_clause_required', 'finns inte ordagrant i originalet'], ['registered_brp_revoked', 'är återkallad'], ['current_signed_brp_agreement', 'inte signerat'],
])('%s har en egen text som säger vad som behövs', (code, text) => {
  expect(registeredBasisText([code])).toContain(text)
  expect(isSafeUserMessage(heldBasisMessage('held', [code]))).toBe(true)
})

it('skälet kan visas för handläggaren och inleds med koden', () => {
  const message = heldBasisMessage('prodat_new_agreement_brp_held', ['registered_brp_wrong_direction', 'okänd_kod'])
  expect(message).toBe('prodat_new_agreement_brp_held:registered_brp_wrong_direction,okänd_kod Den godkända uppgiften gäller den andra riktningen. Kontrollera om avtalet omfattar förbrukning, produktion eller båda.')
  expect(isSafeUserMessage(message)).toBe(true)
})
