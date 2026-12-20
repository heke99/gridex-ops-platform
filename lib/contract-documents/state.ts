/**
 * What a rendered contract document is shown with: the customer's checkbox
 * choices and, once signed, the signing evidence. The document itself (and its
 * hash) never changes at signing; HTML and PDF combine the two.
 *
 * Owner decision 2026-12-20: a business representative need not sign with
 * BankID and no identity check is made, so the evidence shows whatever exists:
 * name, time and method always, the masked personal number only when present.
 */
import { normalizeSwedishIdentityNumber } from '@/lib/validation/customerFields'
import { formatSwedishDateTime } from './fields'
import type { RenderedContractDocument } from './render'

export const CONTRACT_SIGNING_METHODS = ['bankid', 'email_link', 'imported_signed_document'] as const
export type ContractSigningMethod = (typeof CONTRACT_SIGNING_METHODS)[number]

export const CONTRACT_SIGNING_METHOD_LABELS: Readonly<Record<ContractSigningMethod, string>> = Object.freeze({
  bankid: 'BankID',
  email_link: 'Elektronisk signering via personlig länk',
  imported_signed_document: 'Signerat dokument inläst av bolaget',
})

export type ContractSigningEvidence = {
  signerName: string
  /** ISO instant; shown in Stockholm time. */
  signedAt: string
  method: ContractSigningMethod
  /** Only when the method gives one (BankID). Always shown masked. */
  personalNumber?: string | null
  /** For example the BankID order reference or the signing receipt id. */
  verificationNumber?: string | null
}

export type ContractDocumentState = {
  /** The customer's choice per checkbox key. Missing means not ticked. */
  checkboxes: Readonly<Record<string, boolean>>
  /** Present once the customer has signed. */
  signature?: ContractSigningEvidence | null
}

export type ResolvedSignature = {
  signerName: string
  signedAtText: string
  methodLabel: string
  maskedPersonalNumber: string | null
  verificationNumber: string | null
}

export class ContractDocumentStateError extends Error {
  readonly code = 'contract_document_state_invalid'
  constructor(message: string) {
    super(message)
    this.name = 'ContractDocumentStateError'
  }
}

/** "19900101-****"; null when the value is not a personnummer. */
export function maskPersonalNumber(value: string | null | undefined, today: Date = new Date()): string | null {
  if (!value?.trim()) return null
  const identity = normalizeSwedishIdentityNumber(value, 'person', today)
  return identity && identity.value.length === 12 ? `${identity.value.slice(0, 8)}-****` : null
}

const CONTROL = /[\u0000-\u001f\u007f]/

/**
 * Checks the state against the document: only the document's checkboxes, and
 * a signed document must have every required checkbox ticked.
 */
export function resolveContractDocumentState(
  doc: RenderedContractDocument,
  state: ContractDocumentState,
): { checked: ReadonlySet<string>; signature: ResolvedSignature | null } {
  const known = new Set(doc.checkboxes.map((checkbox) => checkbox.key))
  const checked = new Set<string>()
  for (const [key, value] of Object.entries(state.checkboxes ?? {})) {
    if (!known.has(key)) throw new ContractDocumentStateError(`Kryssrutan "${key}" finns inte i avtalsdokumentet.`)
    if (typeof value !== 'boolean') throw new ContractDocumentStateError(`Kryssrutan "${key}" ska vara ikryssad eller inte.`)
    if (value) checked.add(key)
  }
  const evidence = state.signature ?? null
  if (!evidence) return { checked, signature: null }

  const missing = doc.checkboxes.filter((checkbox) => checkbox.required && !checked.has(checkbox.key))
  if (missing.length) {
    throw new ContractDocumentStateError(`Ett signerat avtal måste ha alla obligatoriska kryssrutor ikryssade: ${missing.map((item) => item.key).join(', ')}.`)
  }
  const signerName = evidence.signerName?.trim()
  if (!signerName || CONTROL.test(signerName)) throw new ContractDocumentStateError('Signeringen saknar undertecknarens namn.')
  const signedAt = new Date(evidence.signedAt)
  if (Number.isNaN(signedAt.getTime())) throw new ContractDocumentStateError('Signeringstiden är ingen giltig tidpunkt.')
  if (!(CONTRACT_SIGNING_METHODS as readonly string[]).includes(evidence.method)) {
    throw new ContractDocumentStateError(`Signeringsmetoden "${String(evidence.method)}" är okänd.`)
  }
  const verificationNumber = evidence.verificationNumber?.trim() || null
  if (verificationNumber && CONTROL.test(verificationNumber)) throw new ContractDocumentStateError('Verifikationsnumret innehåller styrtecken.')
  return {
    checked,
    signature: {
      signerName,
      signedAtText: formatSwedishDateTime(signedAt),
      methodLabel: CONTRACT_SIGNING_METHOD_LABELS[evidence.method],
      maskedPersonalNumber: maskPersonalNumber(evidence.personalNumber, signedAt),
      verificationNumber,
    },
  }
}

/** Display text for a signering.* field: the evidence value, or a note before signing. */
export function signingFieldText(key: string, signature: ResolvedSignature | null): string {
  if (!signature) return 'fylls i vid signering'
  if (key === 'signering.namn') return signature.signerName
  if (key === 'signering.tidpunkt') return signature.signedAtText
  if (key === 'signering.metod') return signature.methodLabel
  return ''
}
