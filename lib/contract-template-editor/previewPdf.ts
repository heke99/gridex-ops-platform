/**
 * The PDF preview of a stored template version (draft, published or
 * superseded) with the built-in sample values: unsigned, or "signerad
 * (exempel)" with every checkbox ticked and example signing evidence, which
 * adds the certificate page. Never stored, never sent.
 *
 * The caller has loaded the version within the user's own company
 * (loadContractDocumentTemplateVersion); the stored text must still match its
 * body hash before it is rendered.
 */
import 'server-only'
import type { ContractTemplateIssue } from '@/lib/contract-documents/format'
import { renderContractDocumentPdf } from '@/lib/contract-documents/pdf'
import type { ContractDocumentCustomerKind, ContractDocumentProductKey } from '@/lib/contract-documents/registry'
import { sha256Hex } from '@/lib/contract-documents/validate'
import { renderContractTemplatePreviewDocument } from './preview'
import { contractTemplateSampleSignature, type ContractTemplateSampleToggles } from './sampleValues'

export type ContractTemplatePdfPreviewVersion = {
  versionId: string
  versionNumber: number
  productKey: ContractDocumentProductKey
  customerKind: ContractDocumentCustomerKind
  sourceText: string
  bodySha256: string
}

export type ContractTemplatePdfPreview =
  | { ok: true; pdf: Buffer; fileName: string; documentSha256: string }
  | { ok: false; reason: 'integrity' | 'invalid' | 'render'; errors: ContractTemplateIssue[] }

export async function renderContractTemplatePdfPreview(input: {
  version: ContractTemplatePdfPreviewVersion
  toggles?: Partial<ContractTemplateSampleToggles> | null
  signed: boolean
  now: Date
}): Promise<ContractTemplatePdfPreview> {
  const { version } = input
  if (sha256Hex(version.sourceText) !== version.bodySha256) {
    return { ok: false, reason: 'integrity', errors: [{ code: 'mallhash_stammer_inte', message: 'Versionens text stämmer inte med sin kontrollsumma.' }] }
  }
  const result = renderContractTemplatePreviewDocument({
    sourceText: version.sourceText,
    productKey: version.productKey,
    customerKind: version.customerKind,
    toggles: input.toggles,
    now: input.now,
    versionId: version.versionId,
  })
  if (!result.ok) return { ok: false, reason: result.reason, errors: result.errors }
  const document = result.document
  const state = input.signed
    ? {
        checkboxes: Object.fromEntries(document.checkboxes.map((checkbox) => [checkbox.key, true])),
        signature: contractTemplateSampleSignature({ customerKind: version.customerKind, issuedAt: input.now }),
      }
    : { checkboxes: {} }
  const pdf = await renderContractDocumentPdf(document, state)
  const fileName = `avtalsmall-${version.productKey}-${version.customerKind}-v${version.versionNumber}-`
    + `${input.signed ? 'signerad-exempel' : 'osignerad'}.pdf`
  return { ok: true, pdf, fileName, documentSha256: document.documentSha256 }
}
