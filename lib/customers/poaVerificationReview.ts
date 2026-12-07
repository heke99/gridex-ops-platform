// Manual verification of a fullmakt that awaits verification (a website claim
// stored as pending_verification). The capture records why it is pending in
// metadata.poa_verification.reasons; the customer card shows them, and a
// signer who is not (or cannot be shown to be) the customer may only be
// verified with an explicit, reasoned admin decision that goes to the audit log.

type Row = Record<string, unknown>

const REASON_LABELS: Record<string, string> = {
  signature_not_verified: 'Signaturen är inte verifierad av OPS. Kontrollera signeringsunderlaget.',
  signer_identity_invalid: 'Undertecknarens personnummer är ogiltigt.',
  customer_identity_unverified: 'Kundens person- eller organisationsnummer saknas eller är ogiltigt.',
  signer_identity_mismatch: 'Undertecknaren är inte kunden.',
  signer_authority_unverified: 'Kontrollera att undertecknaren är behörig företrädare (firmatecknare).',
}

/** Reasons that show the signer is not, or cannot be shown to be, the customer
 * (also when the customer's own identity cannot be read to compare with). The
 * database trigger gridex_power_of_attorney_verified_before_signed_v1 uses the
 * same list. */
export const POA_VERIFICATION_OVERRIDE_REASONS: readonly string[] = ['signer_identity_mismatch', 'signer_identity_invalid', 'customer_identity_unverified']
const OVERRIDE_REASONS = new Set(POA_VERIFICATION_OVERRIDE_REASONS)

/** Statuses that make a fullmakt usable (Z03 and other fullmakt-gated steps). */
const UNLOCKING_STATUSES = new Set(['signed', 'accepted', 'active', 'completed'])

/**
 * A fullmakt awaiting verification is signed only through the verification
 * ("Verifiera" on the document), which records the decision and the audit
 * entry. Any other form that would set an unlocking status is refused; the
 * database trigger refuses it as well.
 */
export function assertPoaStatusChangeAllowed(currentStatus: string | null | undefined, requestedStatus: string | null | undefined): void {
  if (currentStatus === 'pending_verification' && UNLOCKING_STATUSES.has(String(requestedStatus ?? ''))) {
    throw new Error('Fullmakten väntar på verifiering. Verifiera den med "Verifiera" på fullmaktsdokumentet, där skälen visas och ett motiverat beslut kan krävas.')
  }
}

export const POA_VERIFICATION_OVERRIDE_MIN_LENGTH = 20

export type PoaVerificationReview = {
  pending: boolean
  reasons: string[]
  labels: string[]
  requiresOverride: boolean
}

function record(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {}
}

export function reviewPoaVerification(poa: Row | null | undefined): PoaVerificationReview {
  const pending = String(poa?.status ?? '') === 'pending_verification'
  const stored = record(record(poa?.metadata).poa_verification).reasons
  const reasons = pending && Array.isArray(stored) ? stored.map(String) : []
  return {
    pending,
    reasons,
    labels: reasons.map((reason) => REASON_LABELS[reason] ?? reason),
    requiresOverride: reasons.some((reason) => OVERRIDE_REASONS.has(reason)),
  }
}

/**
 * The verification decision for the "Verifiera" action. Returns the trimmed
 * override reason when one is required, otherwise null. Throws when a signer
 * mismatch is verified without a reasoned decision.
 */
export function requirePoaVerificationDecision(review: PoaVerificationReview, overrideReason: string | null | undefined): string | null {
  if (!review.requiresOverride) return null
  const reason = overrideReason?.trim() ?? ''
  if (reason.length < POA_VERIFICATION_OVERRIDE_MIN_LENGTH) {
    throw new Error(`Undertecknaren kan inte visas vara kunden. Ange ett motiverat beslut (minst ${POA_VERIFICATION_OVERRIDE_MIN_LENGTH} tecken) för att verifiera fullmakten ändå.`)
  }
  return reason
}

/** metadata.poa_verification after a manual verification. */
export function verifiedPoaVerificationMetadata(poa: Row, input: { actorUserId: string; verifiedAt: string; overrideReason: string | null }): Row {
  const metadata = record(poa.metadata)
  return {
    ...metadata,
    poa_verification: {
      ...record(metadata.poa_verification),
      status: 'verified',
      verified_at: input.verifiedAt,
      verified_by: input.actorUserId,
      override_reason: input.overrideReason,
    },
  }
}
