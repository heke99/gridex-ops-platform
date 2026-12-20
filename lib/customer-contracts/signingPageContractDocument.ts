/**
 * Plan 20261219 avtalsmallar, step C: the frozen contract document as the customer's signing page
 * shows it (app/sign/contract/[token]/page.tsx; the page change is ui-paket patch 31).
 *
 *   loadSigningPageContractDocument(token, receipt)
 *     → { status: 'none' }          the link has no frozen document: the page is unchanged
 *     → { status: 'unverifiable' }  the stored document fails its hash check or belongs to another
 *                                   request, company or contract than the link: nothing is shown
 *                                   and no signing button is offered
 *     → { status: 'unsigned', html, documentSha256, dynamicPriceConsent }
 *         `html` has enabled checkbox inputs (name="contract_checkbox", required where the document
 *         requires the box). The form posts them with contract_document_sha256 = documentSha256;
 *         finalizeOnlineContractSignature refuses any other hash. `dynamicPriceConsent`: the
 *         document has the consent box, so the page shows DYNAMIC_PRICE_RISK_INFORMATION next to
 *         it (the finalize stores DYNAMIC_PRICE_RISK_VERSION with the consent).
 *     → { status: 'signed', html }  the document with the boxes as signed and the signing evidence
 *     → { status: 'signed_unavailable' } signed, but the signature snapshot does not match this
 *         request and document: the page shows no box states rather than wrong ones
 *
 * The HTML comes from lib/contract-documents/html.ts: every value escaped, personnummer masked.
 * Shared by the online signing link and, later, the website and partner signing pages.
 */
import 'server-only'

import { renderContractDocumentHtml } from '@/lib/contract-documents/html'
import type { RenderedContractDocument } from '@/lib/contract-documents/render'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { loadOnlineSignatureContractDocument } from './contractTemplateSigning'
import { hashOnlineSignatureToken, type OnlineSignatureReceipt } from './onlineSigning'
import { documentCheckboxesWith, signedTemplateCheckboxStates, templateSignatureEvidence } from './templateSigningChoices'

export type SigningPageContractDocument =
  | { status: 'none' }
  | { status: 'unverifiable' }
  | { status: 'unsigned'; html: string; documentSha256: string; dynamicPriceConsent: boolean }
  | { status: 'signed'; html: string }
  | { status: 'signed_unavailable' }

type SigningPageReceipt = Pick<OnlineSignatureReceipt,
  'request_id' | 'company_id' | 'contract_id' | 'customer_name' | 'signed_at' | 'signature_snapshot_sha256'>

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** The signed view, from the contract's hash-bound signature snapshot; null when it does not match. */
async function signedHtml(receipt: SigningPageReceipt, document: RenderedContractDocument): Promise<string | null> {
  if (!receipt.signed_at || !receipt.signature_snapshot_sha256) return null
  const { data, error } = await tenantSelect(receipt.company_id, 'customer_contracts', 'id,signature_snapshot,signature_snapshot_sha256')
    .eq('id', receipt.contract_id).maybeSingle()
  if (error) throw new Error('signing_page_contract_read_failed')
  const row = data as { signature_snapshot?: unknown; signature_snapshot_sha256?: string | null } | null
  if (!row || row.signature_snapshot_sha256 !== receipt.signature_snapshot_sha256) return null
  const signature = record(row.signature_snapshot)
  const signed = record(signature.contract_document)
  if (signature.signature_request_id !== receipt.request_id || signed.document_sha256 !== document.documentSha256
    || signed.template_version_id !== document.templateVersionId || signed.template_body_sha256 !== document.bodySha256) {
    return null
  }
  const states = signedTemplateCheckboxStates(document, signed.checkboxes)
  if (!states) return null
  const identity = record(signature.customer_identity_snapshot)
  const fullName = typeof identity.full_name === 'string' && identity.full_name.trim() ? identity.full_name : receipt.customer_name
  try {
    return renderContractDocumentHtml(document, {
      checkboxes: states,
      signature: templateSignatureEvidence(document, {
        customerName: fullName,
        identityPersonalNumber: typeof identity.personal_number === 'string' ? identity.personal_number : null,
        signedAt: receipt.signed_at,
        signatureSnapshotSha256: receipt.signature_snapshot_sha256,
      }),
    })
  } catch {
    // ContractDocumentStateError: evidence the document cannot show; no states rather than wrong ones.
    return null
  }
}

/** The frozen document behind a signing link, as the signing page shows it. */
export async function loadSigningPageContractDocument(token: string, receipt: SigningPageReceipt): Promise<SigningPageContractDocument> {
  const frozen = await loadOnlineSignatureContractDocument(hashOnlineSignatureToken(token))
  if (frozen.status !== 'frozen') return frozen
  if (frozen.requestId !== receipt.request_id || frozen.companyId !== receipt.company_id || frozen.contractId !== receipt.contract_id) {
    return { status: 'unverifiable' }
  }
  const { document } = frozen
  if (receipt.signed_at) {
    const html = await signedHtml(receipt, document)
    return html ? { status: 'signed', html } : { status: 'signed_unavailable' }
  }
  return {
    status: 'unsigned',
    html: renderContractDocumentHtml(document, { checkboxes: {} }, { interactive: true }),
    documentSha256: document.documentSha256,
    dynamicPriceConsent: documentCheckboxesWith(document, 'dynamic_price_consent').length > 0,
  }
}
