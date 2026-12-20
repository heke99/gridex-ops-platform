// Avtalsmallar step A: the server wrapper around the template functions. Reads
// are company-filtered (two companies in one store), publish validates first
// and sends the TypeScript validation hash, database refusals become stable
// codes with Swedish messages, and the published template feeds the renderer.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  store: {} as Record<string, Row[]>,
  reads: [] as { companyId: string; table: string }[],
  readError: null as { message: string } | null,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: mocks.rpc } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (companyId: string, table: string) => {
    mocks.reads.push({ companyId, table })
    let rows = (mocks.store[table] ?? []).filter((row) => row.company_id === companyId)
    const result = () => (mocks.readError ? { data: null, error: mocks.readError } : { data: rows, error: null })
    const chain: Record<string, unknown> = {
      eq: (column: string, value: unknown) => { rows = rows.filter((row) => row[column] === value); return chain },
      order: () => chain,
      maybeSingle: async () => (mocks.readError ? { data: null, error: mocks.readError } : { data: rows[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
    }
    return chain
  },
}))

import {
  ContractDocumentTemplateError,
  contractDocumentTemplateErrorCode,
  getPublishedContractDocumentTemplate,
  isContractDocumentTemplateOwner,
  listContractDocumentTemplates,
  loadContractDocumentTemplateVersion,
  publishContractDocumentTemplateVersion,
  saveContractDocumentTemplateDraft,
} from '@/lib/contract-documents/db'
import { extractContractTemplateKeys } from '@/lib/contract-documents/format'
import { renderContractDocument } from '@/lib/contract-documents/render'
import { sha256Hex, validateContractTemplate } from '@/lib/contract-documents/validate'
import { COMPANY_A, COMPANY_B, ISSUED_AT, starterSource, syntheticValues } from './helpers/contractDocumentFixtures'

const A = COMPANY_A.id, B = COMPANY_B.id
const OWNER_A = 'e0000000-0000-4000-8000-000000000001', OWNER_B = 'e0000000-0000-4000-8000-000000000007'
const SOURCE = starterSource('rorligt_manadspris', 'private')
const T_A = 't000000a-0000-4000-8000-000000000001', T_B = 't000000b-0000-4000-8000-000000000001'
const V_A1 = 'v000000a-0000-4000-8000-000000000001', V_A2 = 'v000000a-0000-4000-8000-000000000002'
const V_B1 = 'v000000b-0000-4000-8000-000000000001'

function version(id: string, company: string, template: string, number: number, status: string, source = SOURCE): Row {
  const keys = extractContractTemplateKeys(source)
  return { id, company_id: company, template_id: template, version_number: number, status, source_text: source,
    body_sha256: sha256Hex(source), field_keys: keys.fieldKeys, checkbox_keys: keys.checkboxKeys,
    validation_sha256: status === 'draft' ? null : 'f'.repeat(64), created_by: OWNER_A, created_at: '2026-12-20T08:00:00Z',
    updated_by: null, updated_at: '2026-12-20T08:00:00Z', published_by: status === 'draft' ? null : OWNER_A,
    published_at: status === 'draft' ? null : '2026-12-20T09:00:00Z', superseded_at: null }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.reads.length = 0
  mocks.readError = null
  mocks.store = {
    contract_document_templates: [
      { id: T_A, company_id: A, product_key: 'rorligt_manadspris', customer_kind: 'private', title: 'Rörligt A' },
      { id: T_B, company_id: B, product_key: 'rorligt_manadspris', customer_kind: 'private', title: 'Rörligt B' },
    ],
    contract_document_template_versions: [
      version(V_A2, A, T_A, 2, 'draft', `${SOURCE}\nUtkast två.`),
      version(V_A1, A, T_A, 1, 'published'),
      version(V_B1, B, T_B, 1, 'draft'),
    ],
    company_memberships: [
      { company_id: A, user_id: OWNER_A, membership_role: 'owner', status: 'active', is_active: true, disabled_at: null, removed_at: null, suspended_at: null },
      { company_id: A, user_id: 'admin-a', membership_role: 'admin', status: 'active', is_active: true, disabled_at: null, removed_at: null, suspended_at: null },
      { company_id: A, user_id: 'old-owner-a', membership_role: 'owner', status: 'active', is_active: true, disabled_at: null, removed_at: '2026-01-01', suspended_at: null },
      { company_id: B, user_id: OWNER_B, membership_role: 'owner', status: 'active', is_active: true, disabled_at: null, removed_at: null, suspended_at: null },
    ],
  }
})

describe('reads are company-filtered', () => {
  it('lists only the company templates with published version, draft and history', async () => {
    const list = await listContractDocumentTemplates(A)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ templateId: T_A, productKey: 'rorligt_manadspris', customerKind: 'private', title: 'Rörligt A' })
    expect(list[0].published?.versionId).toBe(V_A1)
    expect(list[0].draft?.versionId).toBe(V_A2)
    expect(list[0].versions.map((v) => v.versionId)).toEqual([V_A2, V_A1])
    expect(JSON.stringify(list)).not.toContain('source_text')
    expect(mocks.reads.every((read) => read.companyId === A)).toBe(true)
    expect((await listContractDocumentTemplates(B))[0]).toMatchObject({ templateId: T_B, published: null })
  })

  it('loads a version with its text only within its company', async () => {
    const loaded = await loadContractDocumentTemplateVersion(A, V_A1)
    expect(loaded).toMatchObject({ versionId: V_A1, companyId: A, templateId: T_A, productKey: 'rorligt_manadspris',
      customerKind: 'private', sourceText: SOURCE, bodySha256: sha256Hex(SOURCE), status: 'published' })
    expect(await loadContractDocumentTemplateVersion(B, V_A1)).toBeNull()
    expect(await loadContractDocumentTemplateVersion(A, V_B1)).toBeNull()
  })

  it('refuses a missing company before any read, and hides read errors', async () => {
    await expect(listContractDocumentTemplates('  ')).rejects.toMatchObject({ code: 'contract_document_template_scope_required' })
    expect(mocks.reads).toEqual([])
    mocks.readError = { message: 'relation "x" does not exist' }
    const error = await listContractDocumentTemplates(A).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ContractDocumentTemplateError)
    expect((error as Error).message).toBe('Avtalsmallen kunde inte läsas.')
  })

  it('tells the editor whether the user is an active owner, with the database rule', async () => {
    expect(await isContractDocumentTemplateOwner(A, OWNER_A)).toBe(true)
    expect(await isContractDocumentTemplateOwner(A, 'admin-a')).toBe(false)
    expect(await isContractDocumentTemplateOwner(A, 'old-owner-a')).toBe(false)
    expect(await isContractDocumentTemplateOwner(A, OWNER_B)).toBe(false)
    expect(await isContractDocumentTemplateOwner(B, OWNER_B)).toBe(true)
  })
})

describe('saving a draft', () => {
  it('sends the keys read from the text and returns the publish validation', async () => {
    mocks.rpc.mockResolvedValue({ data: { template_id: T_A, version_id: V_A2, version_number: 2, status: 'draft',
      body_sha256: sha256Hex(SOURCE), unchanged: false }, error: null })
    const saved = await saveContractDocumentTemplateDraft({ companyId: A, actorUserId: OWNER_A, productKey: 'rorligt_manadspris',
      customerKind: 'private', title: 'Rörligt A', sourceText: SOURCE, expectedDraftVersionId: V_A2 })
    const keys = extractContractTemplateKeys(SOURCE)
    expect(mocks.rpc).toHaveBeenCalledWith('gridex_contract_document_template_save_draft_v1', {
      p_company_id: A, p_actor_user_id: OWNER_A, p_product_key: 'rorligt_manadspris', p_customer_kind: 'private',
      p_title: 'Rörligt A', p_source_text: SOURCE, p_field_keys: keys.fieldKeys, p_checkbox_keys: keys.checkboxKeys,
      p_expected_draft_version_id: V_A2 })
    expect(saved).toMatchObject({ templateId: T_A, versionId: V_A2, versionNumber: 2, unchanged: false })
    expect(saved.validation.ok).toBe(true)
  })

  it('saves a draft with errors and reports them with line numbers', async () => {
    mocks.rpc.mockResolvedValue({ data: { template_id: T_A, version_id: V_A2, version_number: 2, status: 'draft',
      body_sha256: 'x', unchanged: false }, error: null })
    const saved = await saveContractDocumentTemplateDraft({ companyId: A, actorUserId: OWNER_A, productKey: 'rorligt_manadspris',
      customerKind: 'private', title: 'Rörligt A', sourceText: '# Rubrik\n{{kund.okant}}' })
    expect(saved.validation.ok).toBe(false)
    expect(saved.validation.errors.some((issue) => issue.code === 'okant_falt' && issue.line === 2)).toBe(true)
  })

  it('turns database refusals into stable codes and Swedish messages without the raw text', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'contract_document_template_owner_required', code: '42501' } })
    const error = await saveContractDocumentTemplateDraft({ companyId: A, actorUserId: 'admin-a', productKey: 'kvartspris',
      customerKind: 'business', title: 'T', sourceText: SOURCE }).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'contract_document_template_owner_required',
      message: 'Bara bolagets ägare kan ändra och publicera avtalsmallar.' })
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'connection to 10.0.0.1 refused' } })
    const unknown = await saveContractDocumentTemplateDraft({ companyId: A, actorUserId: OWNER_A, productKey: 'kvartspris',
      customerKind: 'business', title: 'T', sourceText: SOURCE }).catch((caught: unknown) => caught)
    expect(unknown).toMatchObject({ code: 'contract_document_template_failed', message: 'Avtalsmallen kunde inte sparas.' })
    expect(contractDocumentTemplateErrorCode({ message: 'ERROR: contract_document_template_draft_conflict' }))
      .toBe('contract_document_template_draft_conflict')
  })

  it('refuses unknown products and kinds and a missing actor before calling the database', async () => {
    const base = { companyId: A, actorUserId: OWNER_A, title: 'T', sourceText: SOURCE }
    await expect(saveContractDocumentTemplateDraft({ ...base, productKey: 'elpris' as never, customerKind: 'private' }))
      .rejects.toMatchObject({ code: 'contract_document_template_product_invalid' })
    await expect(saveContractDocumentTemplateDraft({ ...base, productKey: 'timpris', customerKind: 'consumer' as never }))
      .rejects.toMatchObject({ code: 'contract_document_template_kind_invalid' })
    await expect(saveContractDocumentTemplateDraft({ ...base, actorUserId: '', productKey: 'timpris', customerKind: 'private' }))
      .rejects.toMatchObject({ code: 'contract_document_template_scope_required' })
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})

describe('publishing', () => {
  it('validates the stored text of the company version and sends its validation hash', async () => {
    mocks.rpc.mockResolvedValue({ data: { template_id: T_A, version_id: V_A2, version_number: 2, status: 'published',
      body_sha256: 'b', published_at: '2026-12-20T10:00:00Z', superseded_version_id: V_A1, already_published: false }, error: null })
    const published = await publishContractDocumentTemplateVersion({ companyId: A, actorUserId: OWNER_A, versionId: V_A2 })
    const expected = validateContractTemplate({ sourceText: `${SOURCE}\nUtkast två.`, productKey: 'rorligt_manadspris', customerKind: 'private' })
    expect(mocks.rpc).toHaveBeenCalledWith('gridex_contract_document_template_publish_v1', {
      p_company_id: A, p_actor_user_id: OWNER_A, p_version_id: V_A2, p_validation_sha256: expected.validationSha256 })
    expect(published).toEqual({ templateId: T_A, versionId: V_A2, versionNumber: 2, bodySha256: 'b',
      publishedAt: '2026-12-20T10:00:00Z', supersededVersionId: V_A1, alreadyPublished: false })
  })

  it('refuses an invalid text with its errors, and another company version, without calling the database', async () => {
    mocks.store.contract_document_template_versions.push(version('v000000a-0000-4000-8000-000000000003', A, T_A, 3, 'draft',
      SOURCE.replace(/^\[ \] villkor\.accept:.*$/m, '')))
    const invalid = await publishContractDocumentTemplateVersion({ companyId: A, actorUserId: OWNER_A,
      versionId: 'v000000a-0000-4000-8000-000000000003' }).catch((caught: unknown) => caught)
    expect(invalid).toMatchObject({ code: 'contract_document_template_invalid' })
    expect((invalid as ContractDocumentTemplateError).issues.map((issue) => issue.code)).toContain('villkor_accept_saknas')
    await expect(publishContractDocumentTemplateVersion({ companyId: A, actorUserId: OWNER_A, versionId: V_B1 }))
      .rejects.toMatchObject({ code: 'contract_document_template_version_not_found' })
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})

describe('the published template for step C', () => {
  function published(overrides: Row = {}): Row {
    return { template_id: T_A, company_id: A, product_key: 'rorligt_manadspris', customer_kind: 'private', title: 'Rörligt A',
      version_id: V_A1, version_number: 1, source_text: SOURCE, body_sha256: sha256Hex(SOURCE),
      field_keys: extractContractTemplateKeys(SOURCE).fieldKeys, checkbox_keys: extractContractTemplateKeys(SOURCE).checkboxKeys,
      validation_sha256: 'f'.repeat(64), published_by: OWNER_A, published_at: '2026-12-20T09:00:00Z', ...overrides }
  }

  it('returns the published version, which renders for the company', async () => {
    mocks.rpc.mockResolvedValue({ data: published(), error: null })
    const template = await getPublishedContractDocumentTemplate(A, 'rorligt_manadspris', 'private')
    expect(mocks.rpc).toHaveBeenCalledWith('gridex_contract_document_template_get_published_v1',
      { p_company_id: A, p_product_key: 'rorligt_manadspris', p_customer_kind: 'private' })
    expect(template).toMatchObject({ companyId: A, versionId: V_A1, versionNumber: 1, sourceText: SOURCE })
    const doc = renderContractDocument({ template: template!, values: syntheticValues('rorligt_manadspris', 'private'), issuedAt: ISSUED_AT })
    expect(doc).toMatchObject({ templateVersionId: V_A1, bodySha256: sha256Hex(SOURCE), companyName: COMPANY_A.namn })
  })

  it('returns null when the company has none, and refuses another company or a changed text', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null })
    expect(await getPublishedContractDocumentTemplate(B, 'rorligt_manadspris', 'private')).toBeNull()
    mocks.rpc.mockResolvedValue({ data: published({ company_id: B }), error: null })
    await expect(getPublishedContractDocumentTemplate(A, 'rorligt_manadspris', 'private'))
      .rejects.toMatchObject({ code: 'contract_document_template_integrity_failed' })
    mocks.rpc.mockResolvedValue({ data: published({ source_text: `${SOURCE}\nändrad` }), error: null })
    await expect(getPublishedContractDocumentTemplate(A, 'rorligt_manadspris', 'private'))
      .rejects.toMatchObject({ code: 'contract_document_template_integrity_failed' })
    mocks.rpc.mockResolvedValue({ data: published({ customer_kind: 'business' }), error: null })
    await expect(getPublishedContractDocumentTemplate(A, 'rorligt_manadspris', 'private'))
      .rejects.toMatchObject({ code: 'contract_document_template_integrity_failed' })
  })
})
