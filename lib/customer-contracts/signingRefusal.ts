// Why the customer's signature was refused, in words the customer can act on. Only the reason key
// travels in the address; the database's codes and texts never reach the customer.

const CHANGED = 'Avtalet har ändrats sedan länken skickades och är inte signerat. Ladda om sidan. Går det fortfarande inte att signera behöver din elhandlare skicka en ny länk.'
const COMPANY = 'Avtalet är inte signerat. Din elhandlare behöver rätta avtalet först, så det hjälper inte att försöka igen. Kontakta din elhandlare.'

export const SIGNING_REFUSAL_TEXT = {
  slutdatum: 'Avtalet är inte signerat, eftersom avtalets slutdatum har passerat. Kontakta din elhandlare om du vill ha ett nytt avtal.',
  prisrisk: 'Avtalet är inte signerat. Kryssa i att du har läst och godkänner informationen om att elpriset kan variera, och försök igen.',
  fullmakt: 'Avtalet är inte signerat. Fullmakten saknar ditt godkännande. Kryssa i rutan för fullmakten och försök igen.',
  andrat: CHANGED,
  elhandlaren: COMPANY,
} as const
export type SigningRefusalReason = keyof typeof SIGNING_REFUSAL_TEXT

const REASONS: Record<string, SigningRefusalReason> = {
  signature_contract_end_date_passed: 'slutdatum',
  dynamic_price_consent_required: 'prisrisk',
  dynamic_price_consent_outdated: 'prisrisk',
  poa_explicit_consent_required: 'fullmakt',
  poa_scopes_without_consent: 'fullmakt',
  contract_not_pending_signature: 'andrat',
  signature_request_scope_changed: 'andrat',
  contract_document_hash_mismatch: 'andrat',
  contract_document_contract_mismatch: 'andrat',
  sales_channel_required: 'andrat',
  sales_channel_customer_kind_changed: 'andrat',
  sales_channel_link_outdated: 'andrat',
  sales_channel_acknowledgement_missing: 'andrat',
  sales_channel_signed_day_mismatch: 'andrat',
  signature_tenant_not_operational: 'elhandlaren',
  signature_exact_locked_chain_invalid: 'elhandlaren',
  signature_legal_document_set_missing: 'elhandlaren',
  signature_pricing_snapshot_missing: 'elhandlaren',
  signature_customer_scope_invalid: 'elhandlaren',
  poa_legal_document_format_unsupported: 'elhandlaren',
  poa_legal_document_invalid: 'elhandlaren',
  poa_legal_document_missing_or_ambiguous: 'elhandlaren',
  poa_site_scope_invalid: 'elhandlaren',
  poa_signer_identity_required: 'elhandlaren',
  poa_authorized_business_signer_required: 'elhandlaren',
  'starts_at is required when status is signed, active, or terminated': 'elhandlaren',
}

/** The reason to show, or null when the customer may simply try again. */
export function signingRefusalReason(error: unknown): SigningRefusalReason | null {
  const message = error && typeof error === 'object' ? (error as { message?: unknown }).message : null
  if (typeof message !== 'string') return null
  const code = message.trim()
  if (Object.hasOwn(REASONS, code)) return REASONS[code]
  const first = code.split(':', 1)[0]
  return Object.hasOwn(REASONS, first) ? REASONS[first] : null
}

export function signingRefusalText(reason: string | null | undefined): string | null {
  return reason && Object.hasOwn(SIGNING_REFUSAL_TEXT, reason) ? SIGNING_REFUSAL_TEXT[reason as SigningRefusalReason] : null
}
