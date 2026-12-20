/**
 * Preview of a company contract template with the built-in sample values
 * (sampleValues.ts), for the admin editor (avtalsmallar step B).
 *
 * The text is validated first (validate.ts); a text with errors is not
 * rendered and the errors, with line numbers, are returned instead. The HTML
 * comes from renderContractDocumentHtml, which escapes every value, so the
 * editor shows exactly what the signing page will show. The PDF uses the same
 * renderer as the signed contract, unsigned or with example signing evidence.
 */
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import type { ContractTemplateIssue } from '@/lib/contract-documents/format'
import { renderContractDocumentHtml } from '@/lib/contract-documents/html'
import type { ContractDocumentCustomerKind, ContractDocumentProductKey } from '@/lib/contract-documents/registry'
import { ContractDocumentRenderError, renderContractDocument, type RenderedContractDocument } from '@/lib/contract-documents/render'
import { sha256Hex, validateContractTemplate } from '@/lib/contract-documents/validate'
import {
  buildContractTemplateSampleValues,
  resolveContractTemplateSampleToggles,
  type ContractTemplateSampleToggles,
} from './sampleValues'

/** The template version id shown for a text that is not saved yet. */
export const UNSAVED_CONTRACT_TEMPLATE_VERSION_ID = 'osparad-text'
/** Longest text the preview renders; the same limit as a saved draft. */
export const CONTRACT_TEMPLATE_PREVIEW_MAX_LENGTH = 200_000

export type ContractTemplatePreviewInput = {
  sourceText: string
  productKey: ContractDocumentProductKey
  customerKind: ContractDocumentCustomerKind
  toggles?: Partial<ContractTemplateSampleToggles> | null
  /** The preview instant: the issue time and the "today" of the sample dates. */
  now: Date
  /** The stored version this text belongs to, when it is saved. */
  versionId?: string | null
}

export type ContractTemplatePreviewDocument =
  | { ok: true; document: RenderedContractDocument; toggles: ContractTemplateSampleToggles; notes: string[] }
  | { ok: false; reason: 'invalid' | 'render'; errors: ContractTemplateIssue[]; toggles: ContractTemplateSampleToggles | null; notes: string[] }

/** Validates the text and renders it with the sample values for the resolved toggles. */
export function renderContractTemplatePreviewDocument(input: ContractTemplatePreviewInput): ContractTemplatePreviewDocument {
  if (typeof input.sourceText !== 'string' || input.sourceText.length > CONTRACT_TEMPLATE_PREVIEW_MAX_LENGTH) {
    return { ok: false, reason: 'invalid', toggles: null, notes: [],
      errors: [{ code: 'for_lang', message: 'Mallen är för lång för att förhandsvisas (högst 200 000 tecken).' }] }
  }
  const validation = validateContractTemplate({ sourceText: input.sourceText, productKey: input.productKey, customerKind: input.customerKind })
  if (!validation.ok || !validation.template) return { ok: false, reason: 'invalid', errors: validation.errors, toggles: null, notes: [] }

  const { toggles, notes } = resolveContractTemplateSampleToggles({
    productKey: input.productKey,
    customerKind: input.customerKind,
    conditionKeys: validation.template.conditionKeys,
    requested: input.toggles,
  })
  const values = buildContractTemplateSampleValues({
    productKey: input.productKey,
    customerKind: input.customerKind,
    toggles,
    today: currentStockholmCalendarDate(input.now),
  })
  try {
    const document = renderContractDocument({
      template: {
        versionId: input.versionId || UNSAVED_CONTRACT_TEMPLATE_VERSION_ID,
        productKey: input.productKey,
        customerKind: input.customerKind,
        sourceText: input.sourceText,
        bodySha256: sha256Hex(input.sourceText),
      },
      values,
      issuedAt: input.now.toISOString(),
    })
    return { ok: true, document, toggles, notes }
  } catch (error) {
    if (error instanceof ContractDocumentRenderError) return { ok: false, reason: 'render', errors: [...error.issues], toggles, notes }
    throw error
  }
}

export type ContractTemplateHtmlPreview =
  | { ok: true; html: string; toggles: ContractTemplateSampleToggles; notes: string[] }
  | { ok: false; reason: 'invalid' | 'render'; errors: ContractTemplateIssue[]; toggles: ContractTemplateSampleToggles | null; notes: string[] }

/** The signing-page HTML of the text with sample values (checkboxes empty and disabled). */
export function renderContractTemplateHtmlPreview(input: ContractTemplatePreviewInput): ContractTemplateHtmlPreview {
  const result = renderContractTemplatePreviewDocument(input)
  if (!result.ok) return result
  return { ok: true, html: renderContractDocumentHtml(result.document, { checkboxes: {} }), toggles: result.toggles, notes: result.notes }
}
