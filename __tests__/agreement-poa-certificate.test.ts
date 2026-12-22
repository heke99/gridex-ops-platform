// The fullmakt inside a signed agreement: the certificate the grid owner gets, where its text comes
// from, and "skapa avtal" with an uploaded agreement. Synthetic values only.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  steps: [] as Array<Record<string, unknown> & { step: string }>, denied: false, importError: null as Error | null, facilityKnown: true,
  outcome: { message: null, problem: null, registered: false } as Record<string, unknown>,
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`) }, unstable_rethrow: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async () => ({ userId: 'staff-a' }),
  requireCompanyOperationalActionAccess: async (company: string, permissions: string[]) => { io.steps.push({ step: 'permission', company, permissions }); if (io.denied) throw Error('denied'); return { userId: 'staff-a' } },
}))
vi.mock('@/lib/tenant/entityGuards', () => ({ loadCustomerTenantContext: async () => ({ companyId: 'company-a' }), assertCustomerSiteTenant: vi.fn(), assertMeteringPointTenant: vi.fn() }))
vi.mock('@/lib/customer-contracts/db', () => ({ createCustomerContract: async () => { io.steps.push({ step: 'create' }); return { id: 'contract-a', status: 'draft' } }, addCustomerContractEvent: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'staff-a' } } }) } }) }))
vi.mock('@/lib/customer-contracts/salesChannelStore', async () => {
  const { salesChannelStoreMock } = await import('./helpers/salesChannelFixture')
  return { ...salesChannelStoreMock(), salesChannelFormProblem: async (_form: unknown, input: Row) =>
    io.facilityKnown || input.agreementPoaCoversInformation ? null : { status: 'invalid', message: 'Anläggnings-ID saknas', field: 'site_id' } }
})
vi.mock('@/lib/customer-contracts/importSignedAgreement', () => ({ importSignedAgreementForContractWithCopy: async () => {
  io.steps.push({ step: 'import' }); if (io.importError) throw io.importError
  return { documentId: 'document-a', documentSha256: 'a'.repeat(64), storagePath: 'path/avtal.pdf', copy: { status: 'queued' } }
} }))
vi.mock('@/lib/customer-contracts/agreementPowerOfAttorney', () => ({ completeAgreementPowerOfAttorney: async (_client: unknown, input: Row) => { io.steps.push({ step: 'fullmakt', ...input }); return io.outcome } }))

const autoSend = vi.hoisted(() => vi.fn())
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({ autoSendSigningLinkAfterCreate: autoSend }))

import { FrozenFeesMissingError } from '@/lib/pricing/frozenFeeCompleteness'
import { createContractAction } from '@/components/admin/customers/contracts/actions'
import { STARTER_CONTRACT_TEMPLATE_KEYS, loadStarterContractTemplate } from '@/lib/contract-documents/starterTemplates'
import { renderContractTemplatePreviewDocument } from '@/lib/contract-template-editor/preview'
import { agreementPoaClauses, agreementPoaScopeSummary, agreementPoaSource, type AgreementPoaSource } from '@/lib/customers/agreementPoaSource'
import { hasPoaSnapshot } from '@/lib/customers/poaReadiness'
import { buildFullmaktPdfLines } from '@/lib/email/fullmaktPdf'

const steps = () => io.steps.map((row) => row.step)

describe('the text of the fullmakt', () => {
  it.each(STARTER_CONTRACT_TEMPLATE_KEYS)('$productKey/$customerKind: only the ticked sections, without price', async ({ productKey, customerKind }) => {
    const { sourceText } = await loadStarterContractTemplate(productKey, customerKind)
    const preview = renderContractTemplatePreviewDocument({ sourceText, productKey, customerKind, now: new Date('2026-12-22T09:00:00Z') })
    if (!preview.ok) throw new Error('template')
    const both = agreementPoaClauses(preview.document.blocks, ['supplier_switch', 'facility_information_lookup'])!
    const information = agreementPoaClauses(preview.document.blocks, ['facility_information_lookup'])!
    const change = agreementPoaClauses(preview.document.blocks, ['supplier_switch'])!
    expect(both).toBe(`${information}\n\n${change}`)
    expect(information).toMatch(/^1\.1 [^]*fullmakt[^]*- Anläggnings-ID/)
    expect(change).toMatch(/^1\.2 [^]*säga upp befintligt elhandelsavtal/)
    expect(both.match(/^1\.\d /gm)).toEqual(['1.1 ', '1.2 '])
    expect(both).not.toMatch(/\d+(,\d+)? (öre|kr)/)
    expect(agreementPoaClauses(preview.document.blocks, ['move_out'])).toBeNull()
  })
})

describe('the certificate', () => {
  const source: AgreementPoaSource = { documentId: 'document-a', sha256: 'b'.repeat(64), signedOn: '2026-12-20', gridOwnerDocument: 'certificate', clauses: '1.2 Fullmakt\nKunden ger fullmakt att byta.' }
  const base = { customerName: 'Anna Exempel', representativeName: 'Bolaget AB', signerName: 'Anna Exempel', method: 'pdf_upload', source: null, signedScopes: ['supplier_switch'], validFrom: '2026-12-20', validTo: '2027-12-19' }

  it('quotes the contract document and says that the original governs', () => {
    const text = buildFullmaktPdfLines({ ...base, agreement: source }).join(' ')
    for (const part of ['Fullmaktsintyg', 'Ur Bolaget ABs avtalsdokument', 'signerade originalet gäller', 'Kunden ger fullmakt att byta.', 'Signeringsdatum: 2026-12-20', 'document-a', 'b'.repeat(64)]) expect(text).toContain(part)
    expect(text).not.toMatch(/pdf_upload|Juridisk text|Metod:/)
  })

  it('never invents a wording', () => {
    const text = buildFullmaktPdfLines({ ...base, agreement: { ...source, clauses: null } }).join(' ').replace(/\s+/g, ' ')
    expect(text).toContain('Fullmaktens ordalydelse finns i det signerade avtalet.')
    expect(text).not.toContain('avtalsdokument för detta avtal')
  })

  it('is read back exactly as frozen; an incomplete reference or another fullmakt is never a certificate', () => {
    const poa = { scope_summary: agreementPoaScopeSummary(source) }
    expect(agreementPoaSource(poa)).toEqual(source)
    // Sendable also when the first archiving failed: the certificate is generated before the mail.
    expect(hasPoaSnapshot(poa)).toBe(true)
    for (const change of [{ source: 'manual_pdf_upload' }, { agreement_sha256: 'x' }, { agreement_document_id: null }]) {
      const other = { scope_summary: { ...poa.scope_summary, ...change } }
      expect(agreementPoaSource(other)).toBeNull()
      expect(hasPoaSnapshot(other)).toBe(false)
    }
  })
})

describe('"skapa avtal" with an uploaded agreement', () => {
  const create = async (values: Record<string, string> = {}) => {
    const form = new FormData()
    for (const [name, value] of Object.entries({ customer_id: 'customer-a', site_id: 'site-a', contract_name: 'Avtal', spot_markup_ore_per_kwh: '0', override_reason: 'Syntetiskt', contract_type: 'variable_monthly',
      signing_method: 'uploaded_signed', signed_date: '2026-12-20', ...values })) form.set(name, value)
    if (form.get('signing_method') === 'uploaded_signed') form.set('signed_agreement_file', new File(['%PDF-1.4 fixture'], 'avtal.pdf', { type: 'application/pdf' }))
    try { return await createContractAction(form) } catch (error) { return new URL((error as Error).message.replace('REDIRECT:', 'http://ops')).searchParams }
  }
  const SWITCH = { poa_in_agreement_switch: 'yes', poa_in_agreement_signer: 'Anna Exempel' }
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-22T09:00:00Z'), toFake: ['Date'] })
    io.steps = []; io.denied = false; io.importError = null; io.facilityKnown = true; io.outcome = { message: 'Fullmakten är registrerad.', problem: null, registered: true }
    return () => vi.useRealTimers()
  })

  it('checks the permission first and registers the fullmakt after the import, bound to the contract', async () => {
    const result = await create(SWITCH) as URLSearchParams
    expect(steps()).toEqual(['permission', 'create', 'import', 'fullmakt'])
    expect(io.steps[0]).toMatchObject({ company: 'company-a', permissions: ['masterdata.write', 'poa.write'] })
    expect(io.steps[3]).toMatchObject({ companyId: 'company-a', customerId: 'customer-a', contractId: 'contract-a', siteId: 'site-a', actorUserId: 'staff-a',
      choice: { scopes: ['supplier_switch'], validFrom: '2026-12-20', validTo: '2027-12-19', sendWholeAgreement: false },
      document: { storagePath: 'path/avtal.pdf', sha256: 'a'.repeat(64), authorizationDocumentId: 'document-a', fileName: 'avtal.pdf' } })
    expect(result.get('notice')).toContain('Fullmakten är registrerad.')
  })

  it('without the switch fullmakt the contract is kept and staff are told that the switch is stopped', async () => {
    io.outcome = { message: null, problem: 'Leverantörsbytet kan inte starta.', registered: false }
    const result = await create() as URLSearchParams
    expect(steps()).toEqual(['create', 'import', 'fullmakt'])
    expect(io.steps[2]).toMatchObject({ choice: null })
    expect(result.get('warning')).toContain('Leverantörsbytet kan inte starta.')
  })

  it.each([
    ['no signer', { poa_in_agreement_switch: 'yes' }, 'poa_in_agreement_signer', false],
    ['no facility', { ...SWITCH, site_id: '' }, 'site_id', false],
    ['no permission', SWITCH, 'poa_in_agreement_switch', true],
  ])('%s: refused before the contract is created', async (_name, values, field, denied) => {
    io.denied = denied
    expect(await create(values)).toMatchObject({ status: 'invalid', field })
    expect(steps()).not.toContain('create')
  })

  it('the information fullmakt in the agreement is enough when the facility id is missing', async () => {
    io.facilityKnown = false
    expect(await create(SWITCH)).toMatchObject({ status: 'invalid', field: 'site_id' })
    expect(await create({ ...SWITCH, poa_in_agreement_information: 'yes' })).toBeInstanceOf(URLSearchParams)
  })

  it('the chosen validity of the fullmakt follows the signing link; a wrong one stops before the contract is created', async () => {
    autoSend.mockReset().mockResolvedValue({ status: 'sent', email: 'kund@example.invalid', message: 'Skickad' })
    const LINK = { signing_method: 'send_for_signing', poa_validity_starts: 'on_signing', poa_validity_ends: 'months' }
    expect(await create({ ...LINK, poa_validity_months: '37' })).toMatchObject({ status: 'invalid', message: expect.stringContaining('mellan 1 och 36') })
    expect(steps()).toEqual([])
    await create({ ...LINK, poa_validity_months: '24' })
    expect(autoSend).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'company-a', contractId: 'contract-a', poaValidity: expect.objectContaining({ ends: 'months', months: '24' }) }))
  })

  it('a missing fee in the frozen price is told by name', async () => {
    io.importError = new FrozenFeesMissingError(['Månadsavgift'], 'import')
    expect((await create() as URLSearchParams).get('warning')).toMatch(/kan inte registreras.*Månadsavgift/)
  })

  it('a refused import registers no fullmakt', async () => {
    io.importError = new Error('refused')
    expect((await create(SWITCH) as URLSearchParams).get('warning')).toBeTruthy()
    expect(steps()).toEqual(['permission', 'create', 'import'])
  })
})
