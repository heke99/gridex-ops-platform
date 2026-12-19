import 'server-only'
import { maskPersonalNumber } from '@/lib/security/signatureEvidence'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { assertSignatureEvidenceReady, evidenceIpHash, hashOnlineSignatureToken, type OnlineSignatureReceipt } from './onlineSigning'

// 6B short term (fullmakt/signering, samlad åtgärdsplan 2026-12-19 row 11v):
// the signing page shows only the masked personal number the contract will
// freeze in its identity snapshot, with "Stämmer inte". Pressing it makes the
// signing fail: every open link of the contract is revoked, the contract moves
// to signature_failed through the contract event command (owner decision
// 2026-12-19) and a reasoned staff follow-up is recorded in the contract's own
// company (gridex_dispute_contract_signature_identity_v1, 20261219481000,
// replaced by 20261219500000). Staff check the identity and send a new signing
// link; the ordinary send path accepts signature_failed.

export const SIGNING_IDENTITY_DISPUTE_REASONS = {
  personal_number_wrong: 'Personnumret är inte mitt',
  not_the_customer: 'Avtalet är inte till mig',
  other: 'Annat',
} as const
export type SigningIdentityDisputeReason = keyof typeof SIGNING_IDENTITY_DISPUTE_REASONS
export const SIGNING_IDENTITY_DISPUTE_COMMENT_MAX = 1000

export type SigningIdentityView = {
  /** "YYYYMMDD-****" or "YYMMDD-****"; null when there is no personal number to show. */
  maskedPersonalNumber: string | null
  /** "Stämmer inte" is offered only before signing and only next to a shown number. */
  canDispute: boolean
}

type CustomerIdentityRow = { customer_type: string | null; personal_number: string | null; identity_number: string | null }

/**
 * The same identity the signing function freezes as personal_number
 * (20261219480000): a private customer's personal_number, else identity_number;
 * for other customer types only a stored personal_number. Never the full number.
 */
export function signingIdentityView(customer: CustomerIdentityRow | null, signed: boolean): SigningIdentityView {
  const trimmed = (value: string | null | undefined) => (typeof value === 'string' && value.trim() ? value.trim() : null)
  const identity = !customer ? null
    : (customer.customer_type ?? 'private') === 'private'
      ? trimmed(customer.personal_number) ?? trimmed(customer.identity_number)
      : trimmed(customer.personal_number)
  const maskedPersonalNumber = maskPersonalNumber(identity)
  return { maskedPersonalNumber, canDispute: !signed && maskedPersonalNumber !== null }
}

/** Reads the receipt's customer in the receipt's own company only. */
export async function loadSigningIdentityView(
  receipt: Pick<OnlineSignatureReceipt, 'company_id' | 'customer_id' | 'signed_at'>,
): Promise<SigningIdentityView> {
  const { data, error } = await tenantSelect(receipt.company_id, 'customers', 'customer_type,personal_number,identity_number')
    .eq('company_id', receipt.company_id)
    .eq('id', receipt.customer_id)
    .maybeSingle()
  if (error) throw new Error('signing_identity_read_failed')
  return signingIdentityView((data as CustomerIdentityRow | null) ?? null, Boolean(receipt.signed_at))
}

export function isSigningIdentityDisputeReason(value: unknown): value is SigningIdentityDisputeReason {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SIGNING_IDENTITY_DISPUTE_REASONS, value)
}

/**
 * "Stämmer inte": everything (company, contract, customer) is resolved from
 * the token in the database; the caller cannot name another company's
 * contract. The contract moves to signature_failed. A repeated click returns
 * the same follow-up (replayed) and changes nothing.
 */
export async function disputeSigningIdentity(input: {
  token: string
  reasonCode: string
  comment?: string | null
  ipAddress?: string | null
  userAgent?: string | null
}): Promise<{ replayed: boolean; taskId: string; companyId: string; contractId: string; contractStatus: string | null }> {
  if (!isSigningIdentityDisputeReason(input.reasonCode)) throw new Error('signature_identity_dispute_reason_invalid')
  const comment = input.comment?.trim() || null
  if (comment && comment.length > SIGNING_IDENTITY_DISPUTE_COMMENT_MAX) throw new Error('signature_identity_dispute_comment_too_long')
  if (input.reasonCode === 'other' && !comment) throw new Error('signature_identity_dispute_comment_required')
  assertSignatureEvidenceReady()
  const { data, error } = await supabaseService.rpc('gridex_dispute_contract_signature_identity_v1', {
    p_token_hash: hashOnlineSignatureToken(input.token),
    p_reason_code: input.reasonCode,
    p_comment: comment,
    p_ip_hash: evidenceIpHash(input.ipAddress),
    p_user_agent: input.userAgent?.slice(0, 1000) ?? null,
  })
  if (error) throw error
  const row = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  if (typeof row.task_id !== 'string' || typeof row.replayed !== 'boolean'
    || typeof row.company_id !== 'string' || typeof row.contract_id !== 'string'
    || (row.contract_status !== undefined && row.contract_status !== null && typeof row.contract_status !== 'string')) {
    throw new Error('signature_identity_dispute_receipt_invalid')
  }
  // contract_status is 'signature_failed' from 20261219500000 on; absent before it.
  return { replayed: row.replayed, taskId: row.task_id, companyId: row.company_id, contractId: row.contract_id,
    contractStatus: typeof row.contract_status === 'string' ? row.contract_status : null }
}

/** Safe diagnostics: a known refusal code or a generic one; never the token or database text. */
export function signingIdentityDisputeFailureCode(error: unknown): string {
  const message = error instanceof Error ? error.message
    : error && typeof error === 'object' ? (error as { message?: unknown }).message : null
  const known = ['signature_identity_dispute_reason_invalid', 'signature_identity_dispute_comment_required',
    'signature_identity_dispute_comment_too_long', 'signature_link_already_used', 'signature_link_expired',
    'signature_link_revoked', 'signature_link_not_found', 'contract_not_pending_signature', 'signature_evidence_secret_missing',
    'online_signature_token_invalid']
  return typeof message === 'string' && known.includes(message) ? message : 'signature_identity_dispute_failed'
}
