/**
 * Plan 20261219 avtalsmallar, step C: the company's published contract template, filled with
 * one contract's facts, as the document the customer signs.
 *
 * API (shared by the staff signing link and, later, website applications and the partner API):
 *
 *   prepareContractTemplateDocument({ companyId, contractId, issuedAt?, poaValidity?, facility? })
 *     → { status: 'no_template' }                      no published template: today's flow
 *     → { status: 'missing_values', template, missing, facility } send is blocked; Swedish labels/reasons
 *     → { status: 'ready', template, document, expectedContractUpdatedAt, facility }
 *   `facility` (contractSendFacility.ts) is the facility values staff entered or confirmed at
 *   send time; the result's `facility` holds the values the document prints and the changes
 *   against the site, for the plan §11 write-back. Facility id, area id and price area may be
 *   missing (owner decision 2026-12-20, plan §11.1); the facility address may not.
 *   The ready document is what gridex_queue_customer_contract_signature_command_v3 freezes on
 *   the signing request (p_contract_document, p_expected_contract_updated_at). The template is
 *   always the contract's own company's (getPublishedContractDocumentTemplate checks it, and the
 *   database checks it again on insert).
 *
 *   loadOnlineSignatureContractDocument(tokenHash)  the frozen document behind a signing link
 *   loadSignatureRequestContractDocument(companyId, requestId)  the same after signing
 *   loadSigningPageContractDocument(token, receipt)  (signingPageContractDocument.ts) the signing
 *     page's view: interactive checkboxes and the hash to post before signing, the signed states after
 *
 * The customer's ticks are mapped by templateSigningChoices.ts and signed through
 * gridex_finalize_customer_contract_signature_v3; a refusal's text for the page is
 * templateSigningErrorText(code, checkboxKey).
 */
import 'server-only'

import { getPublishedContractDocumentTemplate, type PublishedContractDocumentTemplate } from '@/lib/contract-documents/db'
import type { RenderedContractDocument } from '@/lib/contract-documents/render'
import { RENDERED_CONTRACT_DOCUMENT_SCHEMA, renderContractDocument, verifyRenderedContractDocument } from '@/lib/contract-documents/render'
import { poaValidityCustomerText, type PoaValidityChoice } from '@/lib/customers/poaValidity'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { applyContractSendFacility, type ContractSendFacility, type ContractSendFacilityValues } from './contractSendFacility'
import { loadContractDocumentFacts } from './documentFacts'
import { buildContractDocumentValues, contractDocumentRenderMissing, type ContractDocumentMissingValue } from './templateDocumentValues'
import { documentCheckboxesWith } from './templateSigningChoices'

export type ContractTemplateDocumentPreparation =
  | { status: 'no_template'; reason: string }
  | {
    status: 'missing_values'
    template: PublishedContractDocumentTemplate
    missing: ContractDocumentMissingValue[]
    facility: ContractSendFacility
  }
  | {
    status: 'ready'
    template: PublishedContractDocumentTemplate
    document: RenderedContractDocument
    /** The contract row the document was rendered from; the send refuses a later change. */
    expectedContractUpdatedAt: string
    /** The facility values the document prints, and what differs from the site (plan §11 seam). */
    facility: ContractSendFacility
  }

/** Sending is refused while the template document misses values. The message lists them in Swedish. */
export class ContractTemplateSendBlockedError extends Error {
  readonly code = 'contract_template_values_missing'
  constructor(readonly missing: readonly ContractDocumentMissingValue[]) {
    super(`Signeringslänken kan inte skickas förrän avtalsmallen kan fyllas i. Komplettera: ${missing.map((item) => item.label).join(', ')}.`
      + (missing.length ? ` ${[...new Set(missing.map((item) => item.reason))].join(' ')}` : ''))
    this.name = 'ContractTemplateSendBlockedError'
  }
}

/**
 * Rules the document must meet for the existing signing evidence: a contract that needs the
 * dynamic-price consent must have that checkbox, and a product that requires a fullmakt must
 * offer the fullmakt checkbox. Otherwise the customer could not sign it.
 */
function signingCapabilityMissing(
  document: RenderedContractDocument,
  facts: { consentRequired: boolean; poaRequired: boolean },
): ContractDocumentMissingValue[] {
  const missing: ContractDocumentMissingValue[] = []
  if (facts.consentRequired && documentCheckboxesWith(document, 'dynamic_price_consent').length === 0) {
    missing.push({
      key: 'checkbox.dynamic_price_consent',
      label: 'Särskilt samtycke till dynamiskt elpris',
      reason: 'Avtalet har pris eller avräkning per kvart eller timme, men mallen saknar kryssrutan för samtycket.',
    })
  }
  if (facts.poaRequired && documentCheckboxesWith(document, 'poa_switch').length === 0) {
    missing.push({
      key: 'checkbox.poa_switch',
      label: 'Fullmakt för uppsägning och leverantörsbyte',
      reason: 'Avtalsprodukten kräver fullmakt, men mallen saknar kryssrutan för fullmakten.',
    })
  }
  return missing
}

/**
 * The document a contract would be sent with. Without a published template for its product and
 * customer kind the result is `no_template` and the existing flow applies unchanged.
 */
export async function prepareContractTemplateDocument(input: {
  companyId: string
  contractId: string
  /** When the document is issued (frozen); defaults to now. */
  issuedAt?: string
  /** The fullmakt validity frozen on the same request; null or absent: signing day and 12 months. */
  poaValidity?: PoaValidityChoice | null
  /** Facility values staff entered or confirmed when sending (plan §11 seam); a blank value keeps the stored one. */
  facility?: ContractSendFacilityValues | null
}): Promise<ContractTemplateDocumentPreparation> {
  const { companyId, contractId } = input
  // Read before the facts: a change after this instant makes the send refuse (contract_document_stale).
  const { data: row, error } = await tenantSelect(companyId, 'customer_contracts', 'id,updated_at')
    .eq('id', contractId).maybeSingle()
  if (error) throw new Error('contract_template_contract_read_failed')
  const contractRow = row as { id?: string; updated_at?: string | null } | null
  if (!contractRow?.updated_at) throw new Error('contract_template_contract_not_found')
  const loaded = await loadContractDocumentFacts({ companyId, contractId })
  if (!loaded) throw new Error('contract_template_contract_not_found')
  const withValidity = input.poaValidity === undefined ? loaded : {
    ...loaded,
    powerOfAttorney: { ...loaded.powerOfAttorney, validityChoice: input.poaValidity, validityText: poaValidityCustomerText(input.poaValidity) },
  }
  const { facts, facility } = applyContractSendFacility(withValidity, input.facility ?? null)
  const issuedAt = input.issuedAt ?? new Date().toISOString()
  const built = buildContractDocumentValues(facts, { issuedAt })
  if (!built.productKey || !built.customerKind) {
    return { status: 'no_template', reason: facts.contract.product.reason ?? 'Kundtypen är okänd.' }
  }
  const template = await getPublishedContractDocumentTemplate(companyId, built.productKey, built.customerKind)
  if (!template) return { status: 'no_template', reason: 'Bolaget har ingen publicerad avtalsmall för produkten och kundtypen.' }
  if (template.companyId !== companyId) throw new Error('contract_template_company_mismatch')
  if (built.missing.length > 0) return { status: 'missing_values', template, missing: built.missing, facility }
  let document: RenderedContractDocument
  try {
    document = renderContractDocument({ template, values: built.values, issuedAt })
  } catch (renderError) {
    const missing = contractDocumentRenderMissing(renderError)
    if (missing) return { status: 'missing_values', template, missing, facility }
    throw renderError
  }
  const capability = signingCapabilityMissing(document, {
    consentRequired: facts.contract.quarterHourPriceConsent.required,
    // The signing function treats an unknown requirement as required.
    poaRequired: facts.powerOfAttorney.required !== false,
  })
  if (capability.length > 0) return { status: 'missing_values', template, missing: capability, facility }
  return { status: 'ready', template, document, expectedContractUpdatedAt: contractRow.updated_at, facility }
}

type Row = Record<string, unknown>

/** A stored document is used only when its own hash and the request's columns agree. */
function verifiedDocument(row: Row): RenderedContractDocument | null {
  const document = row.document ?? row.contract_document
  if (!document || typeof document !== 'object' || Array.isArray(document)) return null
  const doc = document as RenderedContractDocument
  try {
    if (doc.schema !== RENDERED_CONTRACT_DOCUMENT_SCHEMA || !verifyRenderedContractDocument(doc)) return null
  } catch {
    return null
  }
  const sha = row.document_sha256 ?? row.contract_document_sha256
  const version = row.template_version_id ?? row.contract_template_version_id
  const body = row.template_body_sha256 ?? row.contract_template_body_sha256
  return doc.documentSha256 === sha && doc.templateVersionId === version && doc.bodySha256 === body ? doc : null
}

export type OnlineSignatureContractDocument =
  | { status: 'none' }
  | { status: 'frozen'; requestId: string; companyId: string; contractId: string; document: RenderedContractDocument }
  /** A frozen document whose hashes do not agree: never shown or signed. */
  | { status: 'unverifiable' }

/** The frozen contract document behind a signing link (by token hash); `none` for a request without one. */
export async function loadOnlineSignatureContractDocument(tokenHash: string): Promise<OnlineSignatureContractDocument> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_signature_request_contract_document_v1', args: { p_token_hash: string },
  ) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
  const { data, error } = await rpc('gridex_signature_request_contract_document_v1', { p_token_hash: tokenHash })
  if (error) throw new Error('contract_document_read_failed')
  if (data === null || data === undefined) return { status: 'none' }
  const row = data as Row
  const document = verifiedDocument(row)
  if (!document || typeof row.request_id !== 'string' || typeof row.company_id !== 'string' || typeof row.contract_id !== 'string') {
    return { status: 'unverifiable' }
  }
  return { status: 'frozen', requestId: row.request_id, companyId: row.company_id, contractId: row.contract_id, document }
}

/**
 * The frozen document of one signing request in `companyId`; null for a request without one.
 * Throws when a stored document fails its hash check.
 */
export async function loadSignatureRequestContractDocument(companyId: string, requestId: string, contractId: string): Promise<RenderedContractDocument | null> {
  const { data, error } = await tenantSelect(companyId, 'customer_contract_signature_requests',
    'id,customer_contract_id,contract_document,contract_document_sha256,contract_template_version_id,contract_template_body_sha256')
    .eq('id', requestId).eq('customer_contract_id', contractId).maybeSingle()
  if (error) throw new Error('contract_document_read_failed')
  const row = data as Row | null
  if (!row) throw new Error('contract_document_request_not_found')
  if (row.contract_document === null || row.contract_document === undefined) return null
  const document = verifiedDocument(row)
  if (!document) throw new Error('contract_document_integrity_failed')
  return document
}
