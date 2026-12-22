import type { RenderedContractBlock, RenderedInline } from '@/lib/contract-documents/render'

/**
 * A fullmakt whose evidence is a signed agreement (registerAgreementPowerOfAttorney), as frozen in
 * the fullmakt row's scope_summary. The grid owner gets a certificate (fullmaktsintyg) generated
 * from it: the agreement holds the price and other personal data the grid owner does not need
 * (GDPR art. 5.1 c). Only an express staff choice sends the whole agreement. Pure.
 */
export const AGREEMENT_POA_SOURCE = 'signed_agreement_upload'

export type AgreementPoaGridOwnerDocument = 'certificate' | 'whole_agreement'

export type AgreementPoaSource = {
  documentId: string
  sha256: string
  signedOn: string
  gridOwnerDocument: AgreementPoaGridOwnerDocument
  /** Sections 1.1/1.2 as in the company's contract document for this contract; null when there is none. */
  clauses: string | null
}

type Row = Record<string, unknown>
const plainText = (content: readonly RenderedInline[]) => content.map((part) => part.text).join('')
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

export function agreementPoaScopeSummary(source: AgreementPoaSource): Row {
  return {
    source: AGREEMENT_POA_SOURCE, agreement_document_id: source.documentId, agreement_sha256: source.sha256,
    agreement_signed_on: source.signedOn, grid_owner_document: source.gridOwnerDocument, agreement_poa_text: source.clauses,
  }
}

/** Null for every other fullmakt, and for one whose reference to the agreement is incomplete. */
export function agreementPoaSource(poa: Row | null | undefined): AgreementPoaSource | null {
  const summary = record(poa?.scope_summary)
  const documentId = text(summary.agreement_document_id), sha256 = text(summary.agreement_sha256), signedOn = text(summary.agreement_signed_on)
  if (summary.source !== AGREEMENT_POA_SOURCE || !documentId || !signedOn || !sha256 || !/^[a-f0-9]{64}$/.test(sha256)) return null
  return {
    documentId, sha256, signedOn, clauses: text(summary.agreement_poa_text),
    gridOwnerDocument: summary.grid_owner_document === 'whole_agreement' ? 'whole_agreement' : 'certificate',
  }
}

const CLAUSE_SCOPES: Record<string, string> = { 'fullmakt.information': 'facility_information_lookup', 'fullmakt.byte': 'supplier_switch' }

/** The sections of the fullmakt checkboxes in `scopes`: each from its heading to the next heading. */
export function agreementPoaClauses(blocks: readonly RenderedContractBlock[], scopes: readonly string[]): string | null {
  const sections: string[] = []
  let heading = '', lines: string[] = [], included = false
  const close = () => {
    if (included) sections.push([heading, ...lines].filter(Boolean).join('\n'))
    lines = []
    included = false
  }
  for (const block of blocks) {
    if (block.type === 'heading') {
      close()
      heading = plainText(block.content).trim()
    } else if (block.type === 'checkbox') {
      if (block.key in CLAUSE_SCOPES) included = scopes.includes(CLAUSE_SCOPES[block.key])
      lines.push(plainText(block.content))
    } else if (block.type === 'paragraph') lines.push(...block.lines.map(plainText))
    else if (block.type === 'list') lines.push(...block.items.map((item) => `- ${plainText(item)}`))
  }
  close()
  return sections.length ? sections.join('\n\n') : null
}
