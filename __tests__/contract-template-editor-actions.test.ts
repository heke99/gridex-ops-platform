// masterplan-free: plan 20261219 avtalsmallar step B (server actions and PDF preview route of the template editor).
// Two companies in one store. Proves: only the company's active owner saves, publishes, loads a
// starter text and saves the company contract settings (admins and members are refused before
// the database is asked); the company is always the user's own scope and never the request's;
// draft conflicts and validation errors come back as Swedish messages; raw database text never
// reaches the UI; the PDF preview route serves only versions of the user's own company.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', async () => ({ revalidatePath: (await import('./helpers/contractTemplateEditorMocks')).editorMock.revalidatePath }))
vi.mock('next/navigation', async () => (await import('./helpers/contractTemplateEditorMocks')).navigationModule)
vi.mock('@/lib/supabase/service', async () => (await import('./helpers/contractTemplateEditorMocks')).serviceModule)
vi.mock('@/lib/supabase/tenantQuery', async () => (await import('./helpers/contractTemplateEditorMocks')).tenantQueryModule)
vi.mock('@/lib/supabase/tenantDb', async () => (await import('./helpers/contractTemplateEditorMocks')).tenantDbModule)
vi.mock('@/lib/admin/guards', async () => (await import('./helpers/contractTemplateEditorMocks')).guardsModule)
vi.mock('@/lib/admin/apiGuards', async () => (await import('./helpers/contractTemplateEditorMocks')).apiGuardsModule)

import {
  loadStarterContractTemplateAction,
  previewContractTemplateAction,
  publishContractTemplateAction,
  saveContractDocumentSettingsAction,
  saveContractTemplateDraftAction,
} from '@/app/admin/company-settings/avtalsmallar/actions'
import { GET as previewPdf } from '@/app/api/admin/avtalsmallar/preview/route'
import { sha256Hex } from '@/lib/contract-documents/validate'
import {
  A, ADMIN_A, B, DRAFT_A, MEMBER_A, MEMBER_B, OWNER_A, OWNER_B, PLATFORM_ADMIN, SOURCE, V_A1, V_A2, V_B1,
  editorMock, resetEditorStore,
} from './helpers/contractTemplateEditorMocks'

const OWNER_ONLY_TEMPLATES = 'Bara bolagets ägare kan ändra och publicera avtalsmallar.'
const OWNER_ONLY_SETTINGS = 'Bara bolagets ägare kan ändra avtalsinställningarna.'
const CONFLICT = 'Utkastet har ändrats eller publicerats sedan du öppnade det. Ladda om sidan och försök igen.'
const TARGET = { productKey: 'rorligt_manadspris', customerKind: 'private' }

const signIn = (userId: string, companyId: string | null, isPlatformAdmin = false) => { editorMock.user = { userId, companyId, isPlatformAdmin } }
const rpcNames = () => editorMock.rpc.mock.calls.map((call) => call[0])

function saveResult(versionId: string, versionNumber: number, source: string) {
  return { data: { template_id: 't', version_id: versionId, version_number: versionNumber, status: 'draft', body_sha256: sha256Hex(source), unchanged: false }, error: null }
}

beforeEach(() => {
  resetEditorStore()
})

describe('saving a draft', () => {
  it('saves for the owner of the selected company, with the user as actor and the opened draft as expected', async () => {
    signIn(OWNER_A, A)
    editorMock.rpc.mockResolvedValueOnce(saveResult(V_A2, 2, DRAFT_A))
    const result = await saveContractTemplateDraftAction({ ...TARGET, title: 'Rörligt', sourceText: DRAFT_A, expectedDraftVersionId: V_A2,
      // A company or actor in the request is never read.
      ...({ companyId: B, actorUserId: OWNER_B } as object) })
    expect(result).toMatchObject({ ok: true, versionId: V_A2, versionNumber: 2, errors: [] })
    expect(result.ok && result.message).toBe('Utkastet är sparat som version 2. Mallen klarar kontrollen och kan publiceras.')
    expect(editorMock.rpc).toHaveBeenCalledTimes(1)
    const [name, args] = editorMock.rpc.mock.calls[0]
    expect(name).toBe('gridex_contract_document_template_save_draft_v1')
    expect(args).toMatchObject({ p_company_id: A, p_actor_user_id: OWNER_A, p_product_key: 'rorligt_manadspris', p_customer_kind: 'private',
      p_expected_draft_version_id: V_A2 })
    expect(editorMock.revalidatePath).toHaveBeenCalledWith('/admin/company-settings/avtalsmallar')
  })

  it('saves company B for the owner of B, never touching A', async () => {
    signIn(OWNER_B, B)
    editorMock.rpc.mockResolvedValueOnce(saveResult(V_B1, 1, SOURCE))
    const result = await saveContractTemplateDraftAction({ ...TARGET, title: 'Rörligt', sourceText: SOURCE, expectedDraftVersionId: V_B1 })
    expect(result.ok).toBe(true)
    expect(editorMock.rpc.mock.calls[0][1]).toMatchObject({ p_company_id: B, p_actor_user_id: OWNER_B })
    expect(editorMock.reads.every((read) => read.companyId === B)).toBe(true)
  })

  it.each([
    ['an admin', ADMIN_A, A],
    ['a member', MEMBER_A, A],
    ['the owner of another company', OWNER_B, A],
    ['a platform admin without an owner membership', PLATFORM_ADMIN, A],
  ])('refuses %s before the database is asked', async (_label, userId, companyId) => {
    signIn(userId, companyId, userId === PLATFORM_ADMIN)
    const saved = await saveContractTemplateDraftAction({ ...TARGET, title: 'X', sourceText: DRAFT_A, expectedDraftVersionId: V_A2 })
    expect(saved).toEqual({ ok: false, message: OWNER_ONLY_TEMPLATES, conflict: false, errors: [] })
    const published = await publishContractTemplateAction({ ...TARGET, versionId: V_A2, expectedBodySha256: sha256Hex(DRAFT_A) })
    expect(published).toMatchObject({ ok: false, message: OWNER_ONLY_TEMPLATES })
    const starter = await loadStarterContractTemplateAction(TARGET)
    expect(starter).toMatchObject({ ok: false, message: OWNER_ONLY_TEMPLATES })
    expect(editorMock.rpc).not.toHaveBeenCalled()
  })

  it('refuses a signed-out user in Swedish', async () => {
    const result = await saveContractTemplateDraftAction({ ...TARGET, title: 'X', sourceText: DRAFT_A, expectedDraftVersionId: V_A2 })
    expect(result).toMatchObject({ ok: false, message: 'Du saknar behörighet till bolagets avtalsmallar.' })
    expect(editorMock.rpc).not.toHaveBeenCalled()
  })

  it('reports a draft conflict from the database clearly', async () => {
    signIn(OWNER_A, A)
    editorMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'contract_document_template_draft_conflict' } })
    const result = await saveContractTemplateDraftAction({ ...TARGET, title: 'X', sourceText: DRAFT_A, expectedDraftVersionId: V_A2 })
    expect(result).toEqual({ ok: false, message: CONFLICT, conflict: true, errors: [] })
  })

  it('refuses as a conflict a save without an expected draft when a draft exists (no silent overwrite)', async () => {
    signIn(OWNER_A, A)
    const result = await saveContractTemplateDraftAction({ ...TARGET, title: 'X', sourceText: DRAFT_A, expectedDraftVersionId: null })
    expect(result).toMatchObject({ ok: false, message: CONFLICT, conflict: true })
    const invalid = await saveContractTemplateDraftAction({ ...TARGET, title: 'X', sourceText: DRAFT_A, expectedDraftVersionId: 'inte-ett-id' })
    expect(invalid).toMatchObject({ ok: false, conflict: true })
    expect(editorMock.rpc).not.toHaveBeenCalled()
  })

  it('saves a text with errors as a draft and lists the errors in Swedish with line numbers', async () => {
    signIn(OWNER_A, A)
    const source = `${DRAFT_A}\n{{kund.skostorlek}}`
    editorMock.rpc.mockResolvedValueOnce(saveResult(V_A2, 2, source))
    const result = await saveContractTemplateDraftAction({ ...TARGET, title: 'X', sourceText: source, expectedDraftVersionId: V_A2 })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.message).toMatch(/^Utkastet är sparat som version 2\. Mallen har (ett|\d+) fel som måste rättas innan den kan publiceras\.$/)
    const issue = result.errors.find((item) => item.message.includes('kund.skostorlek'))
    expect(issue).toMatchObject({ line: source.split('\n').length })
    expect(issue?.message).toMatch(/^Rad \d+:/)
  })

  it('never shows raw database text', async () => {
    signIn(OWNER_A, A)
    editorMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'duplicate key value violates unique constraint "x" DETAIL: secret' } })
    const result = await saveContractTemplateDraftAction({ ...TARGET, title: 'X', sourceText: DRAFT_A, expectedDraftVersionId: V_A2 })
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).not.toMatch(/duplicate key|DETAIL|secret/)
  })
})

describe('publishing', () => {
  it('publishes the saved draft for the owner and refreshes the list and the editor', async () => {
    signIn(OWNER_A, A)
    editorMock.rpc.mockResolvedValueOnce({ data: { template_id: 't', version_id: V_A2, version_number: 2, status: 'published',
      body_sha256: sha256Hex(DRAFT_A), published_at: '2026-12-20T11:00:00Z', superseded_version_id: V_A1, already_published: false }, error: null })
    const result = await publishContractTemplateAction({ ...TARGET, versionId: V_A2, expectedBodySha256: sha256Hex(DRAFT_A) })
    expect(result).toMatchObject({ ok: true, versionNumber: 2, message: 'Version 2 är publicerad och låst.' })
    expect(rpcNames()).toEqual(['gridex_contract_document_template_publish_v1'])
    expect(editorMock.rpc.mock.calls[0][1]).toMatchObject({ p_company_id: A, p_actor_user_id: OWNER_A, p_version_id: V_A2 })
    expect(editorMock.revalidatePath).toHaveBeenCalledWith('/admin/company-settings/avtalsmallar/rorligt_manadspris/private')
  })

  it('refuses a draft changed since it was reviewed, and another company\'s version', async () => {
    signIn(OWNER_A, A)
    expect(await publishContractTemplateAction({ ...TARGET, versionId: V_A2, expectedBodySha256: sha256Hex(SOURCE) }))
      .toMatchObject({ ok: false, message: CONFLICT, conflict: true })
    expect(await publishContractTemplateAction({ ...TARGET, versionId: V_B1, expectedBodySha256: sha256Hex(SOURCE) }))
      .toMatchObject({ ok: false, message: 'Versionen finns inte hos bolaget.' })
    expect(await publishContractTemplateAction({ productKey: 'kvartspris', customerKind: 'private', versionId: V_A2, expectedBodySha256: sha256Hex(DRAFT_A) }))
      .toMatchObject({ ok: false, message: 'Versionen finns inte hos bolaget.' })
    expect(editorMock.rpc).not.toHaveBeenCalled()
  })

  it('refuses a draft with errors and returns the errors in Swedish', async () => {
    signIn(OWNER_A, A)
    const broken = `${DRAFT_A}\n{{kund.skostorlek}}`
    const row = editorMock.store.contract_document_template_versions.find((item) => item.id === V_A2)!
    Object.assign(row, { source_text: broken, body_sha256: sha256Hex(broken), field_keys: [...(row.field_keys as string[]), 'kund.skostorlek'].sort() })
    const result = await publishContractTemplateAction({ ...TARGET, versionId: V_A2, expectedBodySha256: sha256Hex(broken) })
    expect(result).toMatchObject({ ok: false, message: 'Mallen kan inte publiceras förrän felen är rättade.', conflict: false })
    expect(!result.ok && result.errors.some((issue) => issue.message.includes('kund.skostorlek') && issue.line)).toBe(true)
    expect(editorMock.rpc).not.toHaveBeenCalled()
  })
})

describe('starter text and preview', () => {
  it('loads the starter text for the owner and flags the newly written products', async () => {
    signIn(OWNER_A, A)
    expect(await loadStarterContractTemplateAction(TARGET)).toMatchObject({ ok: true, newlyWritten: false, sourceText: SOURCE })
    expect(await loadStarterContractTemplateAction({ productKey: 'fastpris', customerKind: 'business' })).toMatchObject({ ok: true, newlyWritten: true })
    expect(await loadStarterContractTemplateAction({ productKey: 'okänd', customerKind: 'private' })).toMatchObject({ ok: false, message: 'Produkten finns inte.' })
  })

  it('previews for anyone who may read the templates, and refuses a signed-out user', async () => {
    signIn(MEMBER_A, A)
    const preview = await previewContractTemplateAction({ ...TARGET, sourceText: SOURCE, toggles: { phone: false } })
    expect(preview).toMatchObject({ ok: true, toggles: { customer: 'private', phone: false } })
    expect(preview.ok && preview.html).toContain('Exempel Kund')
    const refused = await previewContractTemplateAction({ ...TARGET, sourceText: `${SOURCE}\n{{x.y}}`, toggles: null })
    expect(refused).toMatchObject({ ok: false, message: 'Förhandsvisningen visas när mallen inte har några fel. Rätta felen nedan.' })
    editorMock.user = null
    expect(await previewContractTemplateAction({ ...TARGET, sourceText: SOURCE, toggles: null }))
      .toMatchObject({ ok: false, message: 'Du saknar behörighet till bolagets avtalsmallar.' })
    expect(editorMock.rpc).not.toHaveBeenCalled()
  })
})

describe('company contract settings', () => {
  const settingsRow = (url: string | null, court: string | null, payment: string | null) => ({
    data: { company_id: A, contract_withdrawal_info_url: url, contract_district_court: court, contract_payment_method: payment,
      unchanged: false, changed_fields: ['contract_payment_method'] },
    error: null,
  })

  it('saves trimmed values for the owner of the selected company', async () => {
    signIn(OWNER_A, A)
    editorMock.rpc.mockResolvedValueOnce(settingsRow('https://testkraft.example.se/angerratt', 'Linköpings tingsrätt', 'Autogiro'))
    const result = await saveContractDocumentSettingsAction({ withdrawalInfoUrl: ' https://testkraft.example.se/angerratt ',
      districtCourt: 'Linköpings tingsrätt', ...({ companyId: B, paymentMethod: 'Egen text' } as object) })
    expect(result).toEqual({ ok: true, message: 'Avtalsinställningarna är sparade. Nya avtal använder dem direkt.', unchanged: false,
      values: { withdrawalInfoUrl: 'https://testkraft.example.se/angerratt', districtCourt: 'Linköpings tingsrätt', paymentMethod: 'Autogiro' } })
    expect(editorMock.rpc).toHaveBeenCalledWith('gridex_update_company_contract_document_settings_v1', {
      p_company_id: A, p_actor_user_id: OWNER_A, p_withdrawal_info_url: 'https://testkraft.example.se/angerratt',
      // The payment text is derived from the company's payment methods: the current text is kept, a posted one ignored.
      p_district_court: 'Linköpings tingsrätt', p_payment_method: editorMock.store.companies.find((row) => row.id === A)!.contract_payment_method })
    expect(JSON.stringify(editorMock.rpc.mock.calls)).not.toContain('Egen text')
    expect(editorMock.revalidatePath).toHaveBeenCalledWith('/admin/company-settings/avtalsmallar')
  })

  it('saves company B for the owner of B', async () => {
    signIn(OWNER_B, B)
    editorMock.rpc.mockResolvedValueOnce(settingsRow(null, null, 'Faktura'))
    expect((await saveContractDocumentSettingsAction({})).ok).toBe(true)
    expect(editorMock.rpc.mock.calls[0][1]).toMatchObject({ p_company_id: B, p_actor_user_id: OWNER_B, p_withdrawal_info_url: null })
  })

  it.each([['an admin', ADMIN_A, A], ['a member', MEMBER_A, A], ['a member of B', MEMBER_B, B], ['the owner of another company', OWNER_B, A]])(
    'refuses %s before the database is asked', async (_label, userId, companyId) => {
      signIn(userId, companyId)
      expect(await saveContractDocumentSettingsAction({}))
        .toEqual({ ok: false, message: OWNER_ONLY_SETTINGS, fieldErrors: {} })
      expect(editorMock.rpc).not.toHaveBeenCalled()
    })

  it('explains invalid values in Swedish per setting, before the database is asked', async () => {
    signIn(OWNER_A, A)
    const result = await saveContractDocumentSettingsAction({ withdrawalInfoUrl: 'http://testkraft.example.se', districtCourt: 'Linköping' })
    expect(result).toMatchObject({ ok: false, message: 'Rätta de markerade fälten och spara igen.' })
    if (result.ok) return
    expect(result.fieldErrors.withdrawalInfoUrl).toMatch(/^Webbadressen måste vara en fullständig adress som börjar med https:\/\//)
    expect(result.fieldErrors.districtCourt).toMatch(/^Skriv tingsrättens hela namn/)
    expect(editorMock.rpc).not.toHaveBeenCalled()
  })

  it('turns a constraint refusal from the database into the Swedish message of that setting', async () => {
    signIn(OWNER_A, A)
    editorMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'new row for relation "companies" violates check constraint "companies_contract_district_court_check"' } })
    const result = await saveContractDocumentSettingsAction({ districtCourt: 'Linköpings tingsrätt' })
    expect(result).toMatchObject({ ok: false, message: 'Rätta de markerade fälten och spara igen.' })
    expect(!result.ok && result.fieldErrors.districtCourt).toMatch(/^Skriv tingsrättens hela namn/)
    expect(JSON.stringify(result)).not.toContain('violates')

    editorMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'contract_document_template_company_not_operational' } })
    expect(await saveContractDocumentSettingsAction({ districtCourt: 'Linköpings tingsrätt' })).toMatchObject({ ok: false,
      message: 'Bolaget måste vara aktivt eller under onboarding för att avtalsinställningarna ska kunna ändras.' })
    editorMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'connection reset by peer' } })
    expect(await saveContractDocumentSettingsAction({ districtCourt: 'Linköpings tingsrätt' }))
      .toEqual({ ok: false, message: 'Avtalsinställningarna kunde inte sparas. Försök igen.', fieldErrors: {} })
  })
})

describe('PDF preview route', () => {
  const get = (query: string) => previewPdf(new Request(`https://ops.example.test/api/admin/avtalsmallar/preview?${query}`))

  it('serves the PDF of an own version, unsigned or signed (exempel), without caching', async () => {
    signIn(MEMBER_A, A)
    const unsigned = await get(`version=${V_A1}`)
    expect(unsigned.status).toBe(200)
    expect(unsigned.headers.get('content-type')).toBe('application/pdf')
    expect(unsigned.headers.get('content-disposition')).toBe('attachment; filename="avtalsmall-rorligt_manadspris-private-v1-osignerad.pdf"')
    expect(unsigned.headers.get('cache-control')).toBe('private, no-store, max-age=0')
    expect(Buffer.from(await unsigned.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-')
    const signed = await get(`version=${V_A2}&signerad=1&kund=private&telefon=0`)
    expect(signed.status).toBe(200)
    expect(signed.headers.get('content-disposition')).toContain('-v2-signerad-exempel.pdf')
  })

  it('does not find another company\'s version, whatever company the request names', async () => {
    signIn(OWNER_B, B)
    for (const query of [`version=${V_A1}`, `version=${V_A1}&company=${A}&companyId=${A}`]) {
      const response = await get(query)
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'Versionen finns inte hos bolaget.' })
    }
    expect(editorMock.reads.length).toBeGreaterThan(0)
    expect(editorMock.reads.every((read) => read.companyId === B)).toBe(true)
    expect((await get(`version=${V_B1}`)).status).toBe(200)
  })

  it('refuses a missing or malformed version id, a signed-out user and a user without a company', async () => {
    signIn(MEMBER_A, A)
    expect((await get('version=inte-ett-id')).status).toBe(400)
    expect((await get('')).status).toBe(400)
    signIn(MEMBER_A, null)
    expect((await get(`version=${V_A1}`)).status).toBe(403)
    editorMock.user = null
    expect((await get(`version=${V_A1}`)).status).toBe(401)
  })

  it('refuses a stored text that does not match its hash', async () => {
    signIn(MEMBER_A, A)
    const row = editorMock.store.contract_document_template_versions.find((item) => item.id === V_A1)!
    row.source_text = `${SOURCE}\nÄndrad i efterhand.`
    const response = await get(`version=${V_A1}`)
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'Versionens text stämmer inte med sin kontrollsumma.' })
  })
})
