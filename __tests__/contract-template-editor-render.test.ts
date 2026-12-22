// masterplan-free: plan 20261219 avtalsmallar step B (what the template editor pages show to whom).
// Server-renders the list page, the editor page and the client components for two companies.
// Proves: only the company's owner sees edit, publish and settings controls (admins, members and
// platform admins read only); each company sees only its own templates, versions and settings; a
// version id of another company is not shown; Swedish errors are tied to the text box
// (aria-describedby, aria-invalid) with line numbers; every control has a label.
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', async () => ({ revalidatePath: (await import('./helpers/contractTemplateEditorMocks')).editorMock.revalidatePath }))
vi.mock('next/navigation', async () => (await import('./helpers/contractTemplateEditorMocks')).navigationModule)
vi.mock('@/lib/supabase/service', async () => (await import('./helpers/contractTemplateEditorMocks')).serviceModule)
vi.mock('@/lib/supabase/tenantQuery', async () => (await import('./helpers/contractTemplateEditorMocks')).tenantQueryModule)
vi.mock('@/lib/supabase/tenantDb', async () => (await import('./helpers/contractTemplateEditorMocks')).tenantDbModule)
vi.mock('@/lib/admin/guards', async () => (await import('./helpers/contractTemplateEditorMocks')).guardsModule)
vi.mock('@/lib/admin/apiGuards', async () => (await import('./helpers/contractTemplateEditorMocks')).apiGuardsModule)
vi.mock('@/lib/tenant/adminScope', async () => (await import('./helpers/contractTemplateEditorMocks')).adminScopeModule)
vi.mock('@/lib/tenant/governance', async () => (await import('./helpers/contractTemplateEditorMocks')).governanceModule)

import ContractTemplatesPage from '@/app/admin/company-settings/avtalsmallar/page'
import ContractTemplateEditorPage from '@/app/admin/company-settings/avtalsmallar/[product]/[kind]/page'
import ContractDocumentSettingsForm, { type ContractDocumentSettingsFormProps } from '@/components/admin/contract-templates/ContractDocumentSettingsForm'
import ContractTemplateEditor, { type ContractTemplateEditorProps } from '@/components/admin/contract-templates/ContractTemplateEditor'
import { CONTRACT_DOCUMENT_CUSTOMER_KINDS, CONTRACT_DOCUMENT_PRODUCT_KEYS } from '@/lib/contract-documents/registry'
import { sha256Hex } from '@/lib/contract-documents/validate'
import { defaultContractTemplateSampleToggles } from '@/lib/contract-template-editor/sampleValues'
import {
  A, ADMIN_A, B, DRAFT_A, DRAFT_B, MEMBER_A, MEMBER_B, OWNER_A, OWNER_B, PLATFORM_ADMIN, SOURCE, URL_A, URL_B, V_A1, V_A2, V_B1,
  editorMock, resetEditorStore,
} from './helpers/contractTemplateEditorMocks'

const signIn = (userId: string, companyId: string | null, isPlatformAdmin = false) => { editorMock.user = { userId, companyId, isPlatformAdmin } }
const html = (element: ReactElement) => renderToStaticMarkup(element)

async function listPage(): Promise<string> {
  return html(await ContractTemplatesPage())
}
async function editorPage(query: Record<string, string> = {}, product = 'rorligt_manadspris', kind = 'private'): Promise<string> {
  return html(await ContractTemplateEditorPage({ params: Promise.resolve({ product, kind }), searchParams: Promise.resolve(query) }))
}

/** Every <input>, <textarea> and <select> has a <label for> with its id, or an aria-label. */
function expectLabelled(markup: string) {
  const controls = [...markup.matchAll(/<(input|textarea|select)\b[^>]*>/g)].map((match) => match[0])
  for (const control of controls) {
    if (/type="(hidden|radio|checkbox)"/.test(control)) {
      // Radios and checkboxes are wrapped in their <label>.
      continue
    }
    const id = /\sid="([^"]+)"/.exec(control)?.[1]
    const labelled = /aria-label="/.test(control) || (id !== undefined && markup.includes(`for="${id}"`))
    expect(labelled, control).toBe(true)
  }
}

function editorProps(overrides: Partial<ContractTemplateEditorProps> = {}): ContractTemplateEditorProps {
  return {
    productKey: 'rorligt_manadspris', customerKind: 'private', productLabel: 'Rörligt månadspris', kindLabel: 'Privatperson',
    canEdit: true, readOnlyReason: null, initialTitle: 'Rörligt', initialSourceText: DRAFT_A,
    draft: { versionId: V_A2, versionNumber: 2, bodySha256: sha256Hex(DRAFT_A) },
    shownVersion: { versionId: V_A2, versionNumber: 2, statusLabel: 'Utkast' },
    initialErrors: [], initialPreview: null, newlyWrittenStarter: false,
    sampleCustomers: [{ value: 'private', label: 'Privatperson' }],
    defaultToggles: defaultContractTemplateSampleToggles('rorligt_manadspris', 'private'),
    pdfPreviewPath: '/api/admin/avtalsmallar/preview', editorPath: '/admin/company-settings/avtalsmallar/rorligt_manadspris/private',
    ...overrides,
  }
}

beforeEach(() => {
  resetEditorStore()
})

describe('editor component', () => {
  it('shows save, publish and starter controls to the owner only', () => {
    const owner = html(createElement(ContractTemplateEditor, editorProps()))
    expect(owner).toContain('Spara utkast')
    expect(owner).toContain('Publicera…')
    expect(owner).toContain('Börja från startmall')
    expect(owner).not.toMatch(/<textarea[^>]*readonly/i)
    expectLabelled(owner)

    const reader = html(createElement(ContractTemplateEditor, editorProps({ canEdit: false, draft: null,
      readOnlyReason: 'Bara bolagets ägare kan ändra och publicera avtalsmallar.' })))
    expect(reader).not.toContain('Spara utkast')
    expect(reader).not.toContain('Publicera')
    expect(reader).not.toContain('Börja från startmall')
    expect(reader).toMatch(/<textarea[^>]*readOnly=""|<textarea[^>]*readonly/i)
    expect(reader).toContain('data-testid="contract-template-read-only"')
    expect(reader).toContain('Bara bolagets ägare kan ändra och publicera avtalsmallar.')
    expectLabelled(reader)
  })

  it('ties the Swedish errors to the text box and offers a jump to each line', () => {
    const markup = html(createElement(ContractTemplateEditor, editorProps({
      initialErrors: [{ code: 'okant_falt', line: 3, message: 'Rad 3: fältet {{kund.skostorlek}} finns inte.' }],
    })))
    const textarea = /<textarea[^>]*>/.exec(markup)![0]
    expect(textarea).toContain('aria-invalid="true"')
    const describedBy = /aria-describedby="([^"]+)"/.exec(textarea)![1].split(' ')
    expect(describedBy).toHaveLength(2)
    const errorsId = describedBy[1]
    const errorsBlock = markup.slice(markup.indexOf(`id="${errorsId}"`))
    expect(errorsBlock).toContain('data-testid="contract-template-errors"')
    expect(errorsBlock).toContain('Mallen har 1 fel och kan inte publiceras förrän de är rättade')
    expect(errorsBlock).toMatch(/<button type="button"[^>]*>Rad 3: fältet \{\{kund\.skostorlek\}\} finns inte\.<\/button>/)
    // Publishing stays closed while the text has errors.
    expect(markup).toMatch(/<button type="button"[^>]*disabled=""[^>]*>Publicera…<\/button>/)
  })

  it('numbers the lines of the text in a gutter hidden from screen readers', () => {
    const markup = html(createElement(ContractTemplateEditor, editorProps({ initialSourceText: 'a\nb\nc' })))
    expect(markup).toMatch(/<pre aria-hidden="true"[^>]*>1\n2\n3<\/pre>/)
    expect(markup).toContain('3 rader')
  })
})

describe('settings form', () => {
  const props: ContractDocumentSettingsFormProps = {
    canEdit: true, readOnlyReason: null,
    initialValues: { withdrawalInfoUrl: URL_A, districtCourt: 'Linköpings tingsrätt', paymentMethod: null },
    uses: { withdrawalInfoUrl: [{ key: 'rorligt_manadspris.private', label: 'Rörligt månadspris, privatperson', status: 'published', current: false }],
      districtCourt: [], paymentMethod: [] },
    applicability: { withdrawalInfoUrl: 'alla mallar', districtCourt: 'alla mallar', paymentMethod: 'alla mallar' },
    companySettingsHref: '/admin/company-settings',
  }

  it('lets the owner edit the two written settings, and shows the derived payment text, with labels, hints and uses', () => {
    const markup = html(createElement(ContractDocumentSettingsForm, props))
    expect(markup).toContain('Avtalsinställningar')
    expect(markup).toContain('Spara avtalsinställningar')
    expect(markup.match(/<input\b/g)).toHaveLength(2)
    expect(markup).toContain('Bolaget har inte valt betalsätt ännu.')
    expect(markup).toContain('href="/admin/company-settings/betalsatt"')
    expect(markup).toContain(`value="${URL_A}"`)
    expect(markup).toContain('Används i: Rörligt månadspris, privatperson (publicerad)')
    expect(markup).toContain('Ingen av bolagets mallar använder fältet ännu.')
    expect(markup).toContain('data-testid="contract-document-settings-phone"')
    expect(markup).toMatch(/telefonnummer och webbplats är obligatoriska[\s\S]*bolagsinställningarna[\s\S]*Saknas de kan avtalen inte skickas/)
    for (const input of markup.match(/<input[^>]*>/g)!) {
      const id = /\sid="([^"]+)"/.exec(input)![1]
      expect(/aria-describedby="([^"]+)"/.exec(input)![1].split(' ')).toEqual([`${id}-hint`, `${id}-uses`])
    }
    expectLabelled(markup)
  })

  it('shows the values read-only to everyone else', () => {
    const markup = html(createElement(ContractDocumentSettingsForm, { ...props, canEdit: false,
      readOnlyReason: 'Bara bolagets ägare kan ändra avtalsinställningarna.' }))
    expect(markup).not.toMatch(/<input\b|<button\b|<form\b/)
    expect(markup).toContain('Bara bolagets ägare kan ändra avtalsinställningarna.')
    expect(markup).toContain(URL_A)
    expect(markup).toContain('Inte angiven')
  })
})

describe('list page', () => {
  it('lists every template of the registry for the owner, with edit links and the settings form', async () => {
    signIn(OWNER_A, A)
    const markup = await listPage()
    expect(markup.match(/data-template="/g)).toHaveLength(CONTRACT_DOCUMENT_PRODUCT_KEYS.length * CONTRACT_DOCUMENT_CUSTOMER_KINDS.length)
    expect(markup).toMatch(/data-template="rorligt_manadspris\.private"[\s\S]*?data-status="published_with_draft"/)
    expect(markup).toContain('Version 1, publicerad 20 december 2026')
    expect(markup).toContain('Utkast version 2: inga fel, kan publiceras')
    expect(markup).toMatch(/data-template="kvartspris\.private"[\s\S]*?data-status="none"/)
    expect(markup).toContain('aria-label="Redigera Rörligt månadspris, privatperson"')
    expect(markup).toContain('Spara avtalsinställningar')
    expect(markup).toContain(URL_A)
    expect(markup).not.toContain(URL_B)
    expectLabelled(markup)
  })

  it.each([['an admin', ADMIN_A], ['a member', MEMBER_A]])('is read-only for %s', async (_label, userId) => {
    signIn(userId, A)
    const markup = await listPage()
    expect(markup).toContain('Bara bolagets ägare kan ändra och publicera avtalsmallar.')
    expect(markup).not.toContain('>Redigera<')
    expect(markup).toContain('aria-label="Visa Rörligt månadspris, privatperson"')
    expect(markup).not.toContain('Spara avtalsinställningar')
    expect(markup).not.toMatch(/<input\b/)
  })

  it('is read-only for a platform admin without an owner membership', async () => {
    signIn(PLATFORM_ADMIN, A, true)
    const markup = await listPage()
    expect(markup).toContain('som plattformsadministratör i läsläge')
    expect(markup).not.toContain('>Redigera<')
    expect(markup).not.toContain('Spara avtalsinställningar')
  })

  it('shows company B only its own templates and settings', async () => {
    signIn(MEMBER_B, B)
    const markup = await listPage()
    expect(markup).toMatch(/data-template="rorligt_manadspris\.private"[\s\S]*?data-status="draft"/)
    expect(markup).not.toContain('publicerad 20 december 2026')
    expect(markup).toContain(URL_B)
    expect(markup).not.toContain(URL_A)
    expect(editorMock.reads.every((read) => read.companyId === B)).toBe(true)
  })
})

describe('editor page', () => {
  it('warns when the published template lacks what the law requires', async () => {
    const published = editorMock.store.contract_document_template_versions.find((row) => row.id === V_A1)!
    published.source_text = String(published.source_text).replace('[[avsnitt:tvist]]\n', '')
    published.body_sha256 = sha256Hex(String(published.source_text))
    editorMock.user = { userId: OWNER_A, companyId: A }
    const markup = await editorPage()
    expect(markup).toContain('data-testid="contract-templates-outdated"')
    expect(markup).toContain('Nya avtal kan inte skickas med dem förrän')
  })

  it('opens the draft for the owner with history, preview, help and settings', async () => {
    signIn(OWNER_A, A)
    const markup = await editorPage()
    expect(markup).toContain('Spara utkast')
    expect(markup).toContain('Utkast hos Testkraft.')
    expect(markup).not.toContain('Utkast hos Provström.')
    expect(markup).toContain('data-testid="contract-template-history"')
    expect(markup).toContain(`data-version-id="${V_A2}"`)
    expect(markup).toContain(`data-version-id="${V_A1}"`)
    expect(markup).not.toContain(V_B1)
    expect(markup).toContain(sha256Hex(SOURCE).slice(0, 12))
    expect(markup).toContain('Ägare Testkraft')
    expect(markup).toContain('Exempel Kund')
    expect(markup).toContain('data-field-key="bolag.telefon"')
    expect(markup).toContain('[[avsnitt:klagomal]]')
    expect(markup).not.toContain('contract-templates-outdated')
    expect(markup).toContain('Spara avtalsinställningar')
    expect(markup).toContain('Används i: Rörligt månadspris, privatperson')
    expect(markup).toContain(`/api/admin/avtalsmallar/preview?version=${V_A2}`)
    expectLabelled(markup)
  })

  it.each([['an admin', ADMIN_A], ['a member', MEMBER_A]])('is read-only for %s', async (_label, userId) => {
    signIn(userId, A)
    const markup = await editorPage()
    expect(markup).toContain('data-testid="contract-template-read-only"')
    expect(markup).not.toContain('Spara utkast')
    expect(markup).not.toContain('Publicera…')
    expect(markup).not.toContain('Börja från startmall')
    expect(markup).not.toContain('Spara avtalsinställningar')
    expect(markup).toContain('Utkast hos Testkraft.')
  })

  it('shows an older version read-only, also to the owner', async () => {
    signIn(OWNER_A, A)
    const markup = await editorPage({ version: V_A1 })
    expect(markup).toContain('Du ser en äldre version i läsläge.')
    expect(markup).not.toContain('Spara utkast')
    expect(markup).not.toContain('Utkast hos Testkraft.')
  })

  it('does not show a version of another company', async () => {
    signIn(OWNER_A, A)
    const markup = await editorPage({ version: V_B1 })
    expect(markup).toContain('Versionen finns inte hos bolaget.')
    expect(markup).not.toContain('Utkast hos Provström.')
    expect(editorMock.reads.every((read) => read.companyId === A)).toBe(true)

    signIn(OWNER_B, B)
    const other = await editorPage({ version: V_A1 })
    expect(other).toContain('Versionen finns inte hos bolaget.')
    expect(other).toContain('Utkast hos Provström.')
    expect(other).not.toContain('Utkast hos Testkraft.')
    expect(other).not.toContain(DRAFT_A.slice(-30))
  })

  it('opens an empty editor with the newly written banner text available for fastpris', async () => {
    signIn(OWNER_A, A)
    const markup = await editorPage({}, 'fastpris', 'business')
    expect(markup).toContain('Mallen har inga sparade versioner ännu.')
    expect(markup).toContain('Startmallen för Fastpris är nyskriven text som ägaren behöver granska.')
    expect(markup).toContain('Spara utkast')
  })

  it('confirms a publication only for the version that is published now', async () => {
    signIn(OWNER_A, A)
    expect(await editorPage({ publicerad: '1' })).toContain('data-testid="contract-template-published"')
    expect(await editorPage({ publicerad: '2' })).not.toContain('data-testid="contract-template-published"')
  })

  it('answers not found for an unknown product or customer kind', async () => {
    signIn(OWNER_A, A)
    await expect(editorPage({}, 'okänd', 'private')).rejects.toThrow('NEXT_NOT_FOUND')
    await expect(editorPage({}, 'kvartspris', 'okand')).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('keeps company B\'s draft out of company A\'s page and the reverse', async () => {
    signIn(OWNER_B, B)
    const markup = await editorPage()
    expect(markup).toContain('Utkast hos Provström.')
    expect(markup).not.toContain('Utkast hos Testkraft.')
    expect(markup).toContain(URL_B)
    expect(markup).not.toContain(URL_A)
    expect(DRAFT_B).toContain('Provström')
  })
})
