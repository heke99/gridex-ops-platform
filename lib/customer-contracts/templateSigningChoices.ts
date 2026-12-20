/**
 * Plan 20261219 avtalsmallar, step C: what the customer's ticks in a frozen contract
 * document (lib/contract-documents/render.ts) mean for the existing signing evidence.
 *
 * Every checkbox carries its evidence in the document itself (registry.ts), so nothing
 * here names a product or a checkbox key:
 *   poa_information        → fullmakt scope facility_information_lookup
 *   poa_switch             → fullmakt scope supplier_switch (the fullmakt itself)
 *   dynamic_price_consent  → the dynamic-price consent (lib/customer-legal/dynamicPriceConsent.ts)
 *   early_start_request    → the early-start choice of this signing attempt
 *   terms_acceptance,
 *   product_confirmation   → a customer_contract_evidence row per ticked box (the signing function)
 *
 * The signing function (gridex_finalize_customer_contract_signature_v3) checks the same
 * rules again in the database; this module gives the customer a Swedish reason first.
 * Pure: shared by the online signing link and, later, the website and partner channels.
 */
import { contractDocumentCheckbox } from '@/lib/contract-documents/registry'
import type { RenderedContractCheckbox, RenderedContractDocument } from '@/lib/contract-documents/render'
import type { ContractSigningEvidence } from '@/lib/contract-documents/state'
import { sha256Hex } from '@/lib/contract-documents/validate'
import { poaPurposeSentence } from '@/lib/customers/poaPurposes'

/** The fullmakt scopes the online signing can give (same set as ONLINE_POA_SCOPES). */
export const TEMPLATE_POA_SWITCH_SCOPE = 'supplier_switch'
export const TEMPLATE_POA_INFORMATION_SCOPE = 'facility_information_lookup'

/** The early-start text version of a template checkbox: label plus the checksum of the text the customer saw. */
export const TEMPLATE_EARLY_START_TEXT_LABEL = 'avtalsmall-tidig-start'

export type TemplateSigningChoiceCode =
  | 'contract_document_changed'
  | 'contract_checkbox_unknown'
  | 'contract_checkbox_required'
  | 'contract_poa_information_without_switch'
  | 'contract_poa_required'

export class TemplateSigningChoiceError extends Error {
  constructor(readonly code: TemplateSigningChoiceCode, message: string, readonly checkboxKey: string | null = null) {
    super(message)
    this.name = 'TemplateSigningChoiceError'
  }
}

export type TemplateSigningChoices = {
  /** The ticked keys, in the document's order: what the signing function receives. */
  checkboxKeys: string[]
  /** Every checkbox of the document with the customer's choice (for the signed PDF). */
  states: Record<string, boolean>
  powerOfAttorneyAccepted: boolean
  /** The fullmakt scopes exactly as ticked; empty without a fullmakt. */
  powerOfAttorneyScopes: string[]
  dynamicPriceConsentAccepted: boolean
  /** Present only when the document offers the early-start checkbox (a holder of the withdrawal right). */
  earlyStart: { requested: boolean; textVersion: string } | null
}

function checkboxLabel(checkbox: RenderedContractCheckbox): string {
  return contractDocumentCheckbox(checkbox.key)?.label ?? checkbox.text
}

/** The refusal when the page showed another document than the frozen one. */
export const TEMPLATE_DOCUMENT_CHANGED_TEXT = 'Avtalet har ändrats sedan sidan visades. Läs in sidan igen innan du signerar.'

/** The customer's Swedish text per refusal; `contract_checkbox_required` names the box. */
const TEMPLATE_SIGNING_CHOICE_TEXT: Readonly<Record<Exclude<TemplateSigningChoiceCode, 'contract_checkbox_required'>, string>> = Object.freeze({
  contract_document_changed: TEMPLATE_DOCUMENT_CHANGED_TEXT,
  contract_checkbox_unknown: TEMPLATE_DOCUMENT_CHANGED_TEXT,
  contract_poa_information_without_switch: 'Informationsfullmakten kan bara lämnas tillsammans med fullmakten för uppsägning och leverantörsbyte.',
  contract_poa_required: 'Avtalet kräver fullmakt för uppsägning och leverantörsbyte. Kryssa i rutan för fullmakten för att kunna signera.',
})

function requiredCheckboxText(label: string): string {
  return `Kryssa i rutan "${label}" för att kunna signera avtalet.`
}

/**
 * The signing page's text for a refusal the sign action redirected with (?reason=&checkbox=).
 * Only known codes and registry checkbox keys are used: the query string never puts its own
 * text on the page. Null for an unknown code.
 */
export function templateSigningErrorText(reason: string | null | undefined, checkboxKey: string | null | undefined): string | null {
  if (reason === 'contract_checkbox_required') {
    const known = checkboxKey ? contractDocumentCheckbox(checkboxKey) : null
    return known ? requiredCheckboxText(known.label) : 'Kryssa i alla rutor som krävs för att kunna signera avtalet.'
  }
  return reason && Object.prototype.hasOwnProperty.call(TEMPLATE_SIGNING_CHOICE_TEXT, reason)
    ? TEMPLATE_SIGNING_CHOICE_TEXT[reason as keyof typeof TEMPLATE_SIGNING_CHOICE_TEXT]
    : null
}

/** "avtalsmall-tidig-start+sha256:<hex>": the text version the early-start evidence stores. */
export function templateEarlyStartTextVersion(text: string): string {
  return `${TEMPLATE_EARLY_START_TEXT_LABEL}+sha256:${sha256Hex(text)}`
}

/** The document's checkboxes with the given evidence. */
export function documentCheckboxesWith(doc: RenderedContractDocument, evidence: RenderedContractCheckbox['evidence']): RenderedContractCheckbox[] {
  return doc.checkboxes.filter((checkbox) => checkbox.evidence === evidence)
}

/**
 * The evidence for the ticked checkbox keys of a frozen document. Throws a
 * TemplateSigningChoiceError with a Swedish message for the customer when a key is not
 * in the document, a required box is unticked, the information fullmakt is ticked
 * without the fullmakt for supplier switch, or the product requires a fullmakt that was
 * not given.
 */
export function templateSigningChoices(
  doc: RenderedContractDocument,
  ticked: readonly string[],
  options: { powerOfAttorneyRequired: boolean },
): TemplateSigningChoices {
  const known = new Map(doc.checkboxes.map((checkbox) => [checkbox.key, checkbox]))
  const chosen = new Set<string>()
  for (const key of ticked) {
    if (!known.has(key)) {
      throw new TemplateSigningChoiceError('contract_checkbox_unknown', TEMPLATE_SIGNING_CHOICE_TEXT.contract_checkbox_unknown, key)
    }
    chosen.add(key)
  }
  for (const checkbox of doc.checkboxes) {
    if (checkbox.required && !chosen.has(checkbox.key)) {
      throw new TemplateSigningChoiceError('contract_checkbox_required', requiredCheckboxText(checkboxLabel(checkbox)), checkbox.key)
    }
  }
  const tickedWith = (evidence: RenderedContractCheckbox['evidence']) =>
    documentCheckboxesWith(doc, evidence).some((checkbox) => chosen.has(checkbox.key))
  const poaSwitch = tickedWith('poa_switch')
  const poaInformation = tickedWith('poa_information')
  if (poaInformation && !poaSwitch) {
    throw new TemplateSigningChoiceError('contract_poa_information_without_switch', TEMPLATE_SIGNING_CHOICE_TEXT.contract_poa_information_without_switch)
  }
  if (options.powerOfAttorneyRequired && !poaSwitch) {
    throw new TemplateSigningChoiceError('contract_poa_required', TEMPLATE_SIGNING_CHOICE_TEXT.contract_poa_required,
      documentCheckboxesWith(doc, 'poa_switch')[0]?.key ?? null)
  }
  const earlyStartBox = documentCheckboxesWith(doc, 'early_start_request')[0] ?? null
  return {
    checkboxKeys: doc.checkboxes.filter((checkbox) => chosen.has(checkbox.key)).map((checkbox) => checkbox.key),
    states: Object.fromEntries(doc.checkboxes.map((checkbox) => [checkbox.key, chosen.has(checkbox.key)])),
    powerOfAttorneyAccepted: poaSwitch,
    powerOfAttorneyScopes: poaSwitch
      ? [TEMPLATE_POA_SWITCH_SCOPE, ...(poaInformation ? [TEMPLATE_POA_INFORMATION_SCOPE] : [])]
      : [],
    dynamicPriceConsentAccepted: tickedWith('dynamic_price_consent'),
    earlyStart: earlyStartBox
      ? { requested: chosen.has(earlyStartBox.key), textVersion: templateEarlyStartTextVersion(earlyStartBox.text) }
      : null,
  }
}

/**
 * The checkbox states stored in the signature snapshot (contract_document.checkboxes),
 * checked against the document: every box of the document exactly once, nothing else.
 * Null when the snapshot does not match the document.
 */
export function signedTemplateCheckboxStates(doc: RenderedContractDocument, snapshot: unknown): Record<string, boolean> | null {
  if (!Array.isArray(snapshot)) return null
  const states: Record<string, boolean> = {}
  for (const entry of snapshot) {
    if (!entry || typeof entry !== 'object') return null
    const { key, checked } = entry as { key?: unknown; checked?: unknown }
    if (typeof key !== 'string' || typeof checked !== 'boolean' || key in states) return null
    states[key] = checked
  }
  const keys = doc.checkboxes.map((checkbox) => checkbox.key)
  if (keys.length !== Object.keys(states).length || keys.some((key) => !(key in states))) return null
  for (const checkbox of doc.checkboxes) if (checkbox.required && !states[checkbox.key]) return null
  return states
}

/**
 * The package mail's {{agreement_pdf_note}} for a template contract: one signed contract
 * PDF (no separate agreement confirmation) and, when given, the fullmakt.
 */
export function templateContractPdfNote(poaScopes: readonly string[] | null | undefined): string {
  if (!poaScopes) return 'Ditt signerade avtal med alla villkor bifogas som PDF.'
  const purposes = poaPurposeSentence(poaScopes)
  return `Ditt signerade avtal och din fullmakt bifogas som PDF-filer.${purposes ? ` ${purposes}` : ''}`
}

/** The printed text of a field in the document (the first non-empty occurrence); null when absent. */
export function documentFieldText(document: RenderedContractDocument, key: string): string | null {
  const lines: Array<readonly { text: string; field?: string }[]> = []
  for (const block of document.blocks) {
    if (block.type === 'heading' || block.type === 'checkbox') lines.push(block.content)
    else if (block.type === 'paragraph') lines.push(...block.lines)
    else if (block.type === 'list') lines.push(...block.items)
    else if (block.type === 'table') lines.push(...(block.header ?? []), ...block.rows.flat())
  }
  for (const line of lines) {
    const node = line.find((item) => item.field === key)
    if (node?.text.trim()) return node.text.trim()
  }
  return null
}

/**
 * The signing evidence a signed template contract is shown with, in the signed PDF and on the
 * signing page alike. A business customer signs through the representative printed in the
 * document (no BankID or identity check, owner decision 2026-12-20); a personal number is
 * shown only when one exists.
 */
export function templateSignatureEvidence(document: RenderedContractDocument, input: {
  /** The signer's name from the signature snapshot (customer_identity_snapshot.full_name). */
  customerName: string
  /** The personal number in the signature snapshot; not used for a business customer. */
  identityPersonalNumber: string | null
  signedAt: string
  /** The signature snapshot hash: the verification number of the signing. */
  signatureSnapshotSha256: string
}): ContractSigningEvidence {
  const business = document.customerKind === 'business'
  return {
    signerName: business ? documentFieldText(document, 'kund.foretradare') ?? input.customerName : input.customerName,
    signedAt: input.signedAt,
    method: 'email_link',
    personalNumber: business ? documentFieldText(document, 'kund.foretradare_personnummer') : input.identityPersonalNumber,
    verificationNumber: input.signatureSnapshotSha256,
  }
}
