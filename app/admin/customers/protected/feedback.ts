import type { ProtectionClass } from '@/lib/customers/protectedIdentity'

export const CLASS_LABELS: Record<ProtectionClass, string> = {
  population_registration: 'Skyddad folkbokföring',
  secrecy_marking: 'Sekretessmarkering',
  fictitious_identity: 'Fingerade uppgifter',
}

const ERRORS: Record<string, string> = {
  protected_identity_permission_required: 'Du saknar behörighet att hantera skyddade kunder.',
  protected_identity_class_required: 'Välj skyddstyp.',
  protected_identity_evidence_required: 'Ange underlagets referens och datum. Datumet får inte ligga i framtiden.',
  protected_identity_customer_not_found: 'Kunden finns inte i bolaget.',
  protected_identity_registration_required: 'Registrera skyddad folkbokföring innan du kopplar ett kund-id.',
  protected_identity_point_required: 'Anläggningen saknas hos kunden eller saknar nätföretag.',
  protected_identity_grid_id_invalid: 'Nätföretagets kund-id ska ha 1–35 tecken utan mellanslag först eller sist.',
  protected_identity_ordinary_number: 'Värdet är kundens eget person- eller organisationsnummer. Ange nätföretagets kund-id.',
  protected_identity_binding_exists: 'Anläggningen har redan ett kund-id. Avsluta kopplingen innan du registrerar ett nytt.',
  protected_identity_reason_required: 'Ange en orsak, högst 200 tecken.',
  protected_identity_not_found: 'Raden finns inte eller är redan avslutad.',
}

export const PROTECTED_RESULTS: Record<string, string> = {
  registered: 'Skyddet är registrerat. Kundens uppgifter visas bara för en behörig handläggare.',
  bound: 'Nätföretagets kund-id är kopplat till anläggningen.',
  revoked: 'Raden är avslutad.',
}

export const HISTORY_LABELS: Record<string, string> = {
  'protected_identity.registered': 'Skydd registrerat',
  'protected_identity.bound': 'Kund-id kopplat',
  'protected_identity.revoked': 'Avslutad',
  'protected_identity.value_viewed': 'Kund-id visat',
  'protected_identity.card_viewed': 'Kundkort öppnat',
  'protected_identity.card_denied': 'Kundkort nekat',
  'protected_identity.case_viewed': 'Ärende öppnat',
  'protected_identity.case_denied': 'Ärende öppnat utan kunduppgifter',
  'protected_identity.invoice_viewed': 'Faktura öppnad',
  'protected_identity.invoice_denied': 'Faktura nekad',
  'protected_identity.sent_to_billing_partner': 'Uppgifter lämnade till faktureringspartnern',
  'protected_identity.document_viewed': 'Dokument öppnat',
  'protected_identity.document_denied': 'Dokument nekat',
  'protected_identity.intake_viewed': 'Kundintag gjort av behörig handläggare',
  'protected_identity.intake_denied': 'Kundintag stoppat: en behörig handläggare behöver ta över',
  'protected_identity.power_of_attorney_viewed': 'Fullmakt öppnad',
  'protected_identity.power_of_attorney_denied': 'Fullmakt nekad',
  'protected_identity.merge_viewed': 'Kundkort valda för sammanslagning',
  'protected_identity.merge_denied': 'Sammanslagning nekad',
  'protected_identity.merged': 'Kundkort sammanslagna',
}

export function protectedErrorCode(error: unknown): string {
  const code = error instanceof Error ? error.message : ''
  if (Object.hasOwn(ERRORS, code)) return code
  return code === 'Forbidden' || code === 'Unauthorized' ? 'protected_identity_permission_required' : 'protected_identity_unavailable'
}

export function protectedErrorMessage(code: unknown): string | null {
  if (typeof code !== 'string' || !code) return null
  return Object.hasOwn(ERRORS, code) ? ERRORS[code] : 'Åtgärden kunde inte bekräftas. Läs om sidan innan du försöker igen.'
}
