/**
 * Server access to company contract templates (migration 20261219730000).
 *
 * Reads go through tenantSelect (company-filtered). Writes go only through the
 * SECURITY DEFINER functions, which take the acting user and refuse anyone but
 * an active owner of the company (owner decision 1, 2026-12-20). Publishing
 * validates the text here first and sends the validation hash, which the
 * database recomputes from the stored version.
 *
 * The caller (step B route) has authenticated the user and resolved companyId
 * from the user's own scope; the database still checks the owner itself.
 */
import 'server-only'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { extractContractTemplateKeys, type ContractTemplateIssue } from './format'
import {
  isContractDocumentCustomerKind,
  isContractDocumentProductKey,
  type ContractDocumentCustomerKind,
  type ContractDocumentProductKey,
} from './registry'
import type { ContractTemplateVersionInput } from './render'
import { sha256Hex, validateContractTemplate, type ContractTemplateValidation } from './validate'

export type ContractDocumentTemplateVersionStatus = 'draft' | 'published' | 'superseded'

const MESSAGES: Readonly<Record<string, string>> = Object.freeze({
  contract_document_template_service_role_required: 'Avtalsmallen kunde inte sparas: fel databasbehörighet.',
  contract_document_template_scope_required: 'Bolag och användare krävs för att ändra en avtalsmall.',
  contract_document_template_company_not_operational: 'Bolaget måste vara aktivt eller under onboarding för att avtalsmallar ska kunna ändras.',
  contract_document_template_owner_required: 'Bara bolagets ägare kan ändra och publicera avtalsmallar.',
  contract_document_template_product_invalid: 'Produkten finns inte.',
  contract_document_template_kind_invalid: 'Kundslaget finns inte. Använd privat eller företag.',
  contract_document_template_title_invalid: 'Mallen behöver ett namn på högst 200 tecken.',
  contract_document_template_source_empty: 'Mallen är tom.',
  contract_document_template_source_too_large: 'Mallen är för lång (högst 200 000 tecken).',
  contract_document_template_keys_mismatch: 'Fälten i mallen kunde inte läsas entydigt. Ladda om sidan och försök igen.',
  contract_document_template_draft_conflict: 'Utkastet har ändrats eller publicerats sedan du öppnade det. Ladda om sidan och försök igen.',
  contract_document_template_publish_input_invalid: 'Versionen eller kontrollen av mallen saknas.',
  contract_document_template_version_not_found: 'Versionen finns inte hos bolaget.',
  contract_document_template_not_draft: 'Bara ett utkast kan publiceras.',
  contract_document_template_required_content_missing:
    'Mallen saknar obligatoriskt innehåll: godkännande av villkoren, kundens underskrift, samtycke, fullmakt eller ångerrätt.',
  contract_document_template_validation_mismatch: 'Mallen har ändrats sedan den kontrollerades. Ladda om sidan och försök igen.',
  contract_document_template_invalid: 'Mallen kan inte publiceras förrän felen är rättade.',
  contract_document_template_read_failed: 'Avtalsmallen kunde inte läsas.',
  contract_document_template_integrity_failed: 'Den publicerade avtalsmallen stämmer inte med sin kontrollsumma.',
})
const FALLBACK_CODE = 'contract_document_template_failed'
const FALLBACK_MESSAGE = 'Avtalsmallen kunde inte sparas.'

/** A refusal with a stable code and a Swedish message; raw database text never reaches the UI. */
export class ContractDocumentTemplateError extends Error {
  readonly code: string
  /** Template errors with line numbers when the text failed validation. */
  readonly issues: readonly ContractTemplateIssue[]
  constructor(code: string, issues: readonly ContractTemplateIssue[] = []) {
    super(MESSAGES[code] ?? FALLBACK_MESSAGE)
    this.name = 'ContractDocumentTemplateError'
    this.code = MESSAGES[code] ? code : FALLBACK_CODE
    this.issues = issues
  }
}

/** The stable code for a database error, matched against the codes the functions raise. */
export function contractDocumentTemplateErrorCode(error: { message?: string | null } | null | undefined): string {
  const message = error?.message ?? ''
  return Object.keys(MESSAGES).find((code) => message.includes(code)) ?? FALLBACK_CODE
}

type DbError = { message?: string | null; code?: string | null } | null
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: DbError }>
const rpc = (name: string, args: Record<string, unknown>) => (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)

type Row = Record<string, unknown>
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const required = (value: unknown, name: string): string => {
  const normalized = typeof value === 'string' ? value.trim() : ''
  if (!normalized) throw new ContractDocumentTemplateError('contract_document_template_scope_required', [{ code: 'saknas', message: `${name} saknas.` }])
  return normalized
}
const stringArray = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])
const status = (value: unknown): ContractDocumentTemplateVersionStatus =>
  value === 'published' || value === 'superseded' ? value : 'draft'

export type ContractDocumentTemplateVersionSummary = {
  versionId: string
  versionNumber: number
  status: ContractDocumentTemplateVersionStatus
  bodySha256: string
  createdBy: string | null
  createdAt: string | null
  updatedBy: string | null
  updatedAt: string | null
  publishedBy: string | null
  publishedAt: string | null
  supersededAt: string | null
}

export type ContractDocumentTemplateSummary = {
  templateId: string
  productKey: ContractDocumentProductKey
  customerKind: ContractDocumentCustomerKind
  title: string
  published: ContractDocumentTemplateVersionSummary | null
  draft: ContractDocumentTemplateVersionSummary | null
  /** Newest first. */
  versions: ContractDocumentTemplateVersionSummary[]
}

export type ContractDocumentTemplateVersion = ContractDocumentTemplateVersionSummary & ContractTemplateVersionInput & {
  templateId: string
  companyId: string
  title: string
  fieldKeys: string[]
  checkboxKeys: string[]
  validationSha256: string | null
}

const VERSION_COLUMNS =
  'id,template_id,company_id,version_number,status,body_sha256,created_by,created_at,updated_by,updated_at,published_by,published_at,superseded_at'

function versionSummary(row: Row): ContractDocumentTemplateVersionSummary {
  return {
    versionId: String(row.id),
    versionNumber: Number(row.version_number),
    status: status(row.status),
    bodySha256: String(row.body_sha256 ?? ''),
    createdBy: text(row.created_by),
    createdAt: text(row.created_at),
    updatedBy: text(row.updated_by),
    updatedAt: text(row.updated_at),
    publishedBy: text(row.published_by),
    publishedAt: text(row.published_at),
    supersededAt: text(row.superseded_at),
  }
}

function readFailure(): never {
  throw new ContractDocumentTemplateError('contract_document_template_read_failed')
}

/** Every template of the company with its published version, draft and history (no texts). */
export async function listContractDocumentTemplates(companyId: string): Promise<ContractDocumentTemplateSummary[]> {
  const company = required(companyId, 'Bolag')
  const templates = await tenantSelect(company, 'contract_document_templates', 'id,product_key,customer_kind,title')
    .order('product_key').order('customer_kind')
  if (templates.error) readFailure()
  const versions = await tenantSelect(company, 'contract_document_template_versions', VERSION_COLUMNS)
    .order('version_number', { ascending: false })
  if (versions.error) readFailure()
  const byTemplate = new Map<string, ContractDocumentTemplateVersionSummary[]>()
  for (const row of (versions.data ?? []) as unknown as Row[]) {
    const list = byTemplate.get(String(row.template_id)) ?? []
    list.push(versionSummary(row))
    byTemplate.set(String(row.template_id), list)
  }
  return ((templates.data ?? []) as unknown as Row[])
    .filter((row) => isContractDocumentProductKey(row.product_key) && isContractDocumentCustomerKind(row.customer_kind))
    .map((row) => {
      const list = byTemplate.get(String(row.id)) ?? []
      return {
        templateId: String(row.id),
        productKey: row.product_key as ContractDocumentProductKey,
        customerKind: row.customer_kind as ContractDocumentCustomerKind,
        title: String(row.title ?? ''),
        published: list.find((version) => version.status === 'published') ?? null,
        draft: list.find((version) => version.status === 'draft') ?? null,
        versions: list,
      }
    })
}

/** One version with its text, only within companyId; null when the company has no such version. */
export async function loadContractDocumentTemplateVersion(companyId: string, versionId: string): Promise<ContractDocumentTemplateVersion | null> {
  const company = required(companyId, 'Bolag')
  const id = required(versionId, 'Version')
  const version = await tenantSelect(company, 'contract_document_template_versions',
    `${VERSION_COLUMNS},source_text,field_keys,checkbox_keys,validation_sha256`).eq('id', id).maybeSingle()
  if (version.error) readFailure()
  const row = version.data as Row | null
  if (!row) return null
  const template = await tenantSelect(company, 'contract_document_templates', 'id,product_key,customer_kind,title')
    .eq('id', String(row.template_id)).maybeSingle()
  if (template.error) readFailure()
  const templateRow = template.data as Row | null
  if (!templateRow || !isContractDocumentProductKey(templateRow.product_key) || !isContractDocumentCustomerKind(templateRow.customer_kind)) {
    return null
  }
  return {
    ...versionSummary(row),
    templateId: String(templateRow.id),
    companyId: company,
    title: String(templateRow.title ?? ''),
    productKey: templateRow.product_key,
    customerKind: templateRow.customer_kind,
    sourceText: String(row.source_text ?? ''),
    fieldKeys: stringArray(row.field_keys),
    checkboxKeys: stringArray(row.checkbox_keys),
    validationSha256: text(row.validation_sha256),
  }
}

export type SaveContractDocumentTemplateDraftInput = {
  companyId: string
  actorUserId: string
  productKey: ContractDocumentProductKey
  customerKind: ContractDocumentCustomerKind
  title: string
  sourceText: string
  /** The draft the editor opened; a save based on a stale draft is refused. Null for a new draft. */
  expectedDraftVersionId?: string | null
}

export type SavedContractDocumentTemplateDraft = {
  templateId: string
  versionId: string
  versionNumber: number
  bodySha256: string
  /** True when the text equals the stored draft (nothing written, no audit row). */
  unchanged: boolean
  /** The publish validation of the saved text: a draft may be saved with errors, the editor shows them. */
  validation: ContractTemplateValidation
}

/** Saves the company's one draft for a product and kind (creating the template on first save). */
export async function saveContractDocumentTemplateDraft(input: SaveContractDocumentTemplateDraftInput): Promise<SavedContractDocumentTemplateDraft> {
  const companyId = required(input.companyId, 'Bolag')
  const actorUserId = required(input.actorUserId, 'Användare')
  if (!isContractDocumentProductKey(input.productKey)) throw new ContractDocumentTemplateError('contract_document_template_product_invalid')
  if (!isContractDocumentCustomerKind(input.customerKind)) throw new ContractDocumentTemplateError('contract_document_template_kind_invalid')
  const sourceText = typeof input.sourceText === 'string' ? input.sourceText : ''
  const keys = extractContractTemplateKeys(sourceText)
  const { data, error } = await rpc('gridex_contract_document_template_save_draft_v1', {
    p_company_id: companyId,
    p_actor_user_id: actorUserId,
    p_product_key: input.productKey,
    p_customer_kind: input.customerKind,
    p_title: input.title,
    p_source_text: sourceText,
    p_field_keys: keys.fieldKeys,
    p_checkbox_keys: keys.checkboxKeys,
    p_expected_draft_version_id: input.expectedDraftVersionId ?? null,
  })
  if (error) throw new ContractDocumentTemplateError(contractDocumentTemplateErrorCode(error))
  const row = (data ?? {}) as Row
  return {
    templateId: String(row.template_id),
    versionId: String(row.version_id),
    versionNumber: Number(row.version_number),
    bodySha256: String(row.body_sha256),
    unchanged: row.unchanged === true,
    validation: validateContractTemplate({ sourceText, productKey: input.productKey, customerKind: input.customerKind }),
  }
}

export type PublishContractDocumentTemplateVersionInput = {
  companyId: string
  actorUserId: string
  versionId: string
}

export type PublishedContractDocumentTemplateVersion = {
  templateId: string
  versionId: string
  versionNumber: number
  bodySha256: string
  publishedAt: string
  supersededVersionId: string | null
  /** The same version was already published with the same validation: nothing changed. */
  alreadyPublished: boolean
}

/**
 * Validates the stored draft text and publishes it as the company's locked
 * version, superseding the previous one. Refuses with the template errors when
 * validation fails; the database recomputes the validation hash and refuses
 * anyone but an active owner.
 */
export async function publishContractDocumentTemplateVersion(
  input: PublishContractDocumentTemplateVersionInput,
): Promise<PublishedContractDocumentTemplateVersion> {
  const companyId = required(input.companyId, 'Bolag')
  const actorUserId = required(input.actorUserId, 'Användare')
  const version = await loadContractDocumentTemplateVersion(companyId, input.versionId)
  if (!version) throw new ContractDocumentTemplateError('contract_document_template_version_not_found')
  const validation = validateContractTemplate({ sourceText: version.sourceText, productKey: version.productKey, customerKind: version.customerKind })
  if (!validation.ok || !validation.validationSha256) throw new ContractDocumentTemplateError('contract_document_template_invalid', validation.errors)
  const { data, error } = await rpc('gridex_contract_document_template_publish_v1', {
    p_company_id: companyId,
    p_actor_user_id: actorUserId,
    p_version_id: version.versionId,
    p_validation_sha256: validation.validationSha256,
  })
  if (error) throw new ContractDocumentTemplateError(contractDocumentTemplateErrorCode(error))
  const row = (data ?? {}) as Row
  return {
    templateId: String(row.template_id),
    versionId: String(row.version_id),
    versionNumber: Number(row.version_number),
    bodySha256: String(row.body_sha256),
    publishedAt: String(row.published_at),
    supersededVersionId: text(row.superseded_version_id),
    alreadyPublished: row.already_published === true,
  }
}

export type PublishedContractDocumentTemplate = ContractTemplateVersionInput & {
  templateId: string
  companyId: string
  title: string
  versionNumber: number
  fieldKeys: string[]
  checkboxKeys: string[]
  validationSha256: string
  publishedBy: string | null
  publishedAt: string
}

/**
 * The company's published template for a product and kind, or null (step C
 * then falls back to the existing contract document). The result can be passed
 * as `template` to renderContractDocument.
 */
export async function getPublishedContractDocumentTemplate(
  companyId: string,
  productKey: ContractDocumentProductKey,
  customerKind: ContractDocumentCustomerKind,
): Promise<PublishedContractDocumentTemplate | null> {
  const company = required(companyId, 'Bolag')
  if (!isContractDocumentProductKey(productKey)) throw new ContractDocumentTemplateError('contract_document_template_product_invalid')
  if (!isContractDocumentCustomerKind(customerKind)) throw new ContractDocumentTemplateError('contract_document_template_kind_invalid')
  const { data, error } = await rpc('gridex_contract_document_template_get_published_v1', {
    p_company_id: company,
    p_product_key: productKey,
    p_customer_kind: customerKind,
  })
  if (error) throw new ContractDocumentTemplateError('contract_document_template_read_failed')
  if (!data) return null
  const row = data as Row
  const sourceText = String(row.source_text ?? '')
  // Defensive: never hand another company's text, or a text that is not the published one, to the renderer.
  if (row.company_id !== company || row.product_key !== productKey || row.customer_kind !== customerKind
    || row.body_sha256 !== sha256Hex(sourceText)) {
    throw new ContractDocumentTemplateError('contract_document_template_integrity_failed')
  }
  return {
    templateId: String(row.template_id),
    companyId: company,
    title: String(row.title ?? ''),
    versionId: String(row.version_id),
    versionNumber: Number(row.version_number),
    productKey,
    customerKind,
    sourceText,
    bodySha256: String(row.body_sha256),
    fieldKeys: stringArray(row.field_keys),
    checkboxKeys: stringArray(row.checkbox_keys),
    validationSha256: String(row.validation_sha256),
    publishedBy: text(row.published_by),
    publishedAt: String(row.published_at),
  }
}

/**
 * Whether the user is an active owner of the company, with the same rule as
 * the database (gridex_contract_document_template_require_owner_v1). For
 * showing or hiding the editor; the database decides on every write.
 */
export async function isContractDocumentTemplateOwner(companyId: string, userId: string): Promise<boolean> {
  const company = required(companyId, 'Bolag')
  const user = required(userId, 'Användare')
  const { data, error } = await tenantSelect(company, 'company_memberships',
    'membership_role,status,is_active,disabled_at,removed_at,suspended_at').eq('user_id', user)
  if (error) readFailure()
  return ((data ?? []) as unknown as Row[]).some((row) => row.membership_role === 'owner' && row.status === 'active'
    && row.is_active === true && row.disabled_at == null && row.removed_at == null && row.suspended_at == null)
}
