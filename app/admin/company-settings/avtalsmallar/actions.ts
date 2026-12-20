'use server'

/**
 * Server actions of the contract template editor (avtalsmallar step B).
 *
 * Every action authenticates and takes the company from the user's own scope
 * (requireContractTemplateActionScope), never from its arguments; the acting
 * user id is the authenticated user. Saving and publishing are for the
 * company's active owner only; the database checks the owner again and writes
 * the audit rows (contract_document_template.draft_saved / .published).
 * Refusals come back as Swedish messages; raw database text never reaches the UI.
 */
import { revalidatePath } from 'next/cache'
import { unstable_rethrow } from 'next/navigation'
import {
  ContractDocumentTemplateError,
  listContractDocumentTemplates,
  loadContractDocumentTemplateVersion,
  publishContractDocumentTemplateVersion,
  saveContractDocumentTemplateDraft,
} from '@/lib/contract-documents/db'
import type { ContractTemplateIssue } from '@/lib/contract-documents/format'
import {
  isContractDocumentCustomerKind,
  isContractDocumentProductKey,
  type ContractDocumentCustomerKind,
  type ContractDocumentProductKey,
} from '@/lib/contract-documents/registry'
import { loadStarterContractTemplate } from '@/lib/contract-documents/starterTemplates'
import {
  CONTRACT_TEMPLATE_ACCESS_MESSAGES,
  CONTRACT_TEMPLATE_LIST_PATH,
  ContractTemplateEditorAccessError,
  contractTemplateEditorPath,
  requireContractTemplateActionScope,
} from '@/lib/contract-template-editor/access'
import {
  ContractDocumentCompanySettingsError,
  updateContractDocumentCompanySettings,
} from '@/lib/contract-template-editor/companySettings'
import type {
  ContractDocumentCompanySettingKey,
  ContractDocumentCompanySettings,
} from '@/lib/contract-template-editor/companySettingsRules'
import { renderContractTemplateHtmlPreview } from '@/lib/contract-template-editor/preview'
import type { ContractTemplateSampleToggles } from '@/lib/contract-template-editor/sampleValues'
import { isUuid } from '@/lib/validation/uuid'

const CONFLICT_CODES = new Set(['contract_document_template_draft_conflict', 'contract_document_template_validation_mismatch'])

type Issue = Pick<ContractTemplateIssue, 'code' | 'message' | 'line' | 'key'>

const plainIssues = (issues: readonly ContractTemplateIssue[]): Issue[] =>
  issues.map(({ code, message, line, key }) => ({ code, message, ...(line ? { line } : {}), ...(key ? { key } : {}) }))

type Target = { productKey: ContractDocumentProductKey; customerKind: ContractDocumentCustomerKind }

function target(input: { productKey?: unknown; customerKind?: unknown } | null | undefined): Target {
  const productKey = input?.productKey
  const customerKind = input?.customerKind
  if (!isContractDocumentProductKey(productKey)) throw new ContractDocumentTemplateError('contract_document_template_product_invalid')
  if (!isContractDocumentCustomerKind(customerKind)) throw new ContractDocumentTemplateError('contract_document_template_kind_invalid')
  return { productKey, customerKind }
}

type Failure = { ok: false; message: string; conflict: boolean; errors: Issue[] }

function failure(error: unknown, fallback: string): Failure {
  unstable_rethrow(error)
  if (error instanceof ContractTemplateEditorAccessError) return { ok: false, message: error.message, conflict: false, errors: [] }
  if (error instanceof ContractDocumentTemplateError) {
    return { ok: false, message: error.message, conflict: CONFLICT_CODES.has(error.code), errors: plainIssues(error.issues) }
  }
  return { ok: false, message: fallback, conflict: false, errors: [] }
}

export type ContractTemplateSaveResult =
  | { ok: true; message: string; versionId: string; versionNumber: number; bodySha256: string; unchanged: boolean; errors: Issue[] }
  | Failure

/**
 * Saves the company's one draft for the product and kind. `expectedDraftVersionId`
 * is the draft the editor opened, or null when it opened without a draft; a
 * save based on a stale state is refused as a conflict.
 */
export async function saveContractTemplateDraftAction(input: {
  productKey: string
  customerKind: string
  title: string
  sourceText: string
  expectedDraftVersionId: string | null
}): Promise<ContractTemplateSaveResult> {
  try {
    const { productKey, customerKind } = target(input)
    const scope = await requireContractTemplateActionScope({ requireOwner: true })
    const expected = typeof input.expectedDraftVersionId === 'string' && input.expectedDraftVersionId.trim()
      ? input.expectedDraftVersionId.trim() : null
    if (expected && !isUuid(expected)) throw new ContractDocumentTemplateError('contract_document_template_draft_conflict')
    if (!expected) {
      // The database overwrites an existing draft when no draft id is given. The editor opened
      // without a draft, so a draft that exists now was saved by someone else: refuse.
      const current = (await listContractDocumentTemplates(scope.companyId))
        .find((template) => template.productKey === productKey && template.customerKind === customerKind)
      if (current?.draft) throw new ContractDocumentTemplateError('contract_document_template_draft_conflict')
    }
    const saved = await saveContractDocumentTemplateDraft({
      companyId: scope.companyId,
      actorUserId: scope.userId,
      productKey,
      customerKind,
      title: typeof input.title === 'string' ? input.title : '',
      sourceText: typeof input.sourceText === 'string' ? input.sourceText : '',
      expectedDraftVersionId: expected,
    })
    revalidatePath(CONTRACT_TEMPLATE_LIST_PATH)
    const errors = plainIssues(saved.validation.errors)
    const base = saved.unchanged ? `Utkastet (version ${saved.versionNumber}) är oförändrat.` : `Utkastet är sparat som version ${saved.versionNumber}.`
    return {
      ok: true,
      message: errors.length
        ? `${base} Mallen har ${errors.length === 1 ? 'ett fel' : `${errors.length} fel`} som måste rättas innan den kan publiceras.`
        : `${base} Mallen klarar kontrollen och kan publiceras.`,
      versionId: saved.versionId,
      versionNumber: saved.versionNumber,
      bodySha256: saved.bodySha256,
      unchanged: saved.unchanged,
      errors,
    }
  } catch (error) {
    return failure(error, 'Utkastet kunde inte sparas. Försök igen.')
  }
}

export type ContractTemplatePublishResult =
  | { ok: true; message: string; versionId: string; versionNumber: number; publishedAt: string; alreadyPublished: boolean }
  | Failure

/**
 * Publishes the saved draft the editor shows. `expectedBodySha256` is the hash
 * of the text the owner saved and reviewed; a draft changed since is refused.
 */
export async function publishContractTemplateAction(input: {
  productKey: string
  customerKind: string
  versionId: string
  expectedBodySha256: string
}): Promise<ContractTemplatePublishResult> {
  try {
    const { productKey, customerKind } = target(input)
    const scope = await requireContractTemplateActionScope({ requireOwner: true })
    const versionId = typeof input.versionId === 'string' ? input.versionId.trim() : ''
    if (!isUuid(versionId)) throw new ContractDocumentTemplateError('contract_document_template_publish_input_invalid')
    const version = await loadContractDocumentTemplateVersion(scope.companyId, versionId)
    if (!version || version.productKey !== productKey || version.customerKind !== customerKind) {
      throw new ContractDocumentTemplateError('contract_document_template_version_not_found')
    }
    if (version.status !== 'draft' && version.status !== 'published') throw new ContractDocumentTemplateError('contract_document_template_not_draft')
    if (version.bodySha256 !== input.expectedBodySha256) throw new ContractDocumentTemplateError('contract_document_template_draft_conflict')
    const published = await publishContractDocumentTemplateVersion({ companyId: scope.companyId, actorUserId: scope.userId, versionId })
    revalidatePath(CONTRACT_TEMPLATE_LIST_PATH)
    revalidatePath(contractTemplateEditorPath(productKey, customerKind))
    return {
      ok: true,
      message: published.alreadyPublished
        ? `Version ${published.versionNumber} var redan publicerad.`
        : `Version ${published.versionNumber} är publicerad och låst.`,
      versionId: published.versionId,
      versionNumber: published.versionNumber,
      publishedAt: published.publishedAt,
      alreadyPublished: published.alreadyPublished,
    }
  } catch (error) {
    return failure(error, 'Versionen kunde inte publiceras. Försök igen.')
  }
}

export type ContractTemplateStarterResult =
  | { ok: true; title: string; sourceText: string; newlyWritten: boolean }
  | Failure

/** The starter template text for the product and kind; nothing is saved. */
export async function loadStarterContractTemplateAction(input: { productKey: string; customerKind: string }): Promise<ContractTemplateStarterResult> {
  try {
    const { productKey, customerKind } = target(input)
    await requireContractTemplateActionScope({ requireOwner: true })
    const starter = await loadStarterContractTemplate(productKey, customerKind)
    return { ok: true, title: starter.title, sourceText: starter.sourceText, newlyWritten: starter.newlyWritten }
  } catch (error) {
    return failure(error, 'Startmallen kunde inte läsas.')
  }
}

export type ContractTemplatePreviewResult =
  | { ok: true; html: string; toggles: ContractTemplateSampleToggles; notes: string[] }
  | { ok: false; message: string; errors: Issue[]; notes: string[] }

/**
 * The signing-page HTML of the text in the editor with the built-in sample
 * values. Reads nothing from the company; needs read access to the templates.
 */
export async function previewContractTemplateAction(input: {
  productKey: string
  customerKind: string
  sourceText: string
  toggles: Partial<ContractTemplateSampleToggles> | null
}): Promise<ContractTemplatePreviewResult> {
  try {
    const { productKey, customerKind } = target(input)
    await requireContractTemplateActionScope()
    const result = renderContractTemplateHtmlPreview({
      sourceText: typeof input.sourceText === 'string' ? input.sourceText : '',
      productKey,
      customerKind,
      toggles: input.toggles && typeof input.toggles === 'object' ? input.toggles : null,
      now: new Date(),
    })
    if (result.ok) return { ok: true, html: result.html, toggles: result.toggles, notes: result.notes }
    return {
      ok: false,
      message: result.reason === 'invalid'
        ? 'Förhandsvisningen visas när mallen inte har några fel. Rätta felen nedan.'
        : 'Mallen kunde inte fyllas i med exempeluppgifterna.',
      errors: plainIssues(result.errors),
      notes: result.notes,
    }
  } catch (error) {
    const refused = failure(error, 'Förhandsvisningen kunde inte skapas.')
    return { ok: false, message: refused.message, errors: refused.errors, notes: [] }
  }
}

export type ContractDocumentSettingsSaveResult =
  | { ok: true; message: string; values: ContractDocumentCompanySettings; unchanged: boolean }
  | { ok: false; message: string; fieldErrors: Partial<Record<ContractDocumentCompanySettingKey, string>> }

const SETTINGS_OWNER_MESSAGE = 'Bara bolagets ägare kan ändra avtalsinställningarna.'

/**
 * Saves the company's contract settings (withdrawal web address, district
 * court, payment method) as the acting owner. The company is the user's
 * selected company; an empty value clears the setting.
 */
export async function saveContractDocumentSettingsAction(input: {
  withdrawalInfoUrl?: unknown
  districtCourt?: unknown
  paymentMethod?: unknown
}): Promise<ContractDocumentSettingsSaveResult> {
  try {
    const scope = await requireContractTemplateActionScope({ requireOwner: true })
    const saved = await updateContractDocumentCompanySettings({
      companyId: scope.companyId,
      actorUserId: scope.userId,
      values: { withdrawalInfoUrl: input?.withdrawalInfoUrl, districtCourt: input?.districtCourt, paymentMethod: input?.paymentMethod },
    })
    revalidatePath(CONTRACT_TEMPLATE_LIST_PATH)
    revalidatePath(`${CONTRACT_TEMPLATE_LIST_PATH}/[product]/[kind]`, 'page')
    return {
      ok: true,
      message: saved.unchanged ? 'Avtalsinställningarna är oförändrade.' : 'Avtalsinställningarna är sparade. Nya avtal använder dem direkt.',
      values: saved.values,
      unchanged: saved.unchanged,
    }
  } catch (error) {
    unstable_rethrow(error)
    if (error instanceof ContractTemplateEditorAccessError) {
      return { ok: false, message: error.message === CONTRACT_TEMPLATE_ACCESS_MESSAGES.ownerRequired ? SETTINGS_OWNER_MESSAGE : error.message, fieldErrors: {} }
    }
    if (error instanceof ContractDocumentCompanySettingsError) return { ok: false, message: error.message, fieldErrors: error.fieldErrors }
    return { ok: false, message: 'Avtalsinställningarna kunde inte sparas. Försök igen.', fieldErrors: {} }
  }
}
