// Legal and critical customer mail (lib/email/sendCompanyEmail.ts re-exports isLegalOrCritical).
// Kept in its own module so the outbox worker and the verified-sender hold can classify a held
// mail without importing the send pipeline (which imports the outbox).

export const LEGAL_OR_CRITICAL_EMAIL_KEYS: readonly string[] = [
  'contract.summary_sent',
  'contract.package_sent',
  'contract.confirmation_sent',
  'contract.copy_sent',
  'contract.cooling_off_sent',
  'switch.started',
  'switch.confirmed',
  'switch.action_required',
  'switch.cancellation_failed',
  'switch.current_supplier_information',
  'customer.welcome_active',
  'supply.assigned_information',
  'supply.assigned_quarterly_information',
  'contract.end_information',
  // 12 kap. 11 § information before the term ends and the 12 kap. 15 § confirmation (QB23 renewal notices).
  'contract.renewal_information',
  'contract.renewal_confirmation',
  'withdrawal.portal_late_notice',
  // ML 17 kap.: the credit note itself reaches the customer.
  'invoice.credit_note_issued',
]

export function isLegalOrCritical(input: { legalOrCritical?: boolean; eventKey?: string | null; templateKey?: string | null }) {
  if (input.legalOrCritical) return true
  const key = input.eventKey ?? input.templateKey
  return typeof key === 'string' && LEGAL_OR_CRITICAL_EMAIL_KEYS.includes(key)
}
