// H46: what the registration form says when nothing was saved. The heading names the
// kind of problem and the text names the cause. Database texts and codes are never
// shown; they are logged with the reference that staff see.

import { databaseRefusal } from '@/lib/errors/databaseRefusals'

export type IntakeErrorText = { title: string; message: string; technical: boolean; field?: 'facilityId' | 'meterPointId' }

const NOT_SAVED = 'Kunden har inte sparats'
const DATABASE_CODE = /^(PGRST\d+|[0-9A-Z]{5})$/

const ONBOARDING: Record<string, { message: string; field?: IntakeErrorText['field'] }> = {
  facility_identity_conflict: { message: 'Anläggnings-ID:t finns hos en annan kund i bolaget. Kontrollera numret. Flyttar kunden in eller tar över: registrera utflytt eller avslut på den andra kunden och försök igen.', field: 'facilityId' },
  metering_point_identity_conflict: { message: 'Mätpunkts-ID:t finns hos en annan kund i bolaget. Kontrollera numret. Flyttar kunden in eller tar över: registrera utflytt eller avslut på den andra kunden och försök igen.', field: 'meterPointId' },
  customer_number_assignment_failed: { message: 'Kunden kunde inte få ett kundnummer. Försök igen.' },
}

export function intakeErrorText(error: unknown, reference: string): IntakeErrorText {
  const row = (error && typeof error === 'object' ? error : {}) as { code?: unknown; message?: unknown; name?: unknown }
  const code = typeof row.code === 'string' ? row.code : ''
  const message = typeof row.message === 'string' ? row.message.trim() : ''
  const known = ONBOARDING[code]
  if (known) return { title: NOT_SAVED, technical: false, ...known }
  const refusal = databaseRefusal(error)
  if (refusal) return { title: NOT_SAVED, message: refusal.message, technical: false }
  if (code === '42501') return { title: 'Du saknar behörighet', message: 'Din roll får inte registrera kunden så här. Be bolagets administratör om behörighet.', technical: false }
  if (code === '57014' || /fetch failed|timeout|timed out|ECONN/i.test(message)) {
    return { title: 'Ingen kontakt med systemet', message: `Svaret dröjde för länge. Kontrollera kundlistan innan du försöker igen, så att kunden inte registreras två gånger. Referens: ${reference}.`, technical: true }
  }
  if (code === '23505') return { title: NOT_SAVED, message: `En uppgift som ska vara unik finns redan i bolaget. Sök efter kunden på namn, personnummer och anläggnings-ID. Referens: ${reference}.`, technical: true }
  // A stop written for staff is a whole sentence. Database texts and codes are not.
  const forStaff = error instanceof Error && !DATABASE_CODE.test(code) && !/^(TypeError|RangeError|ReferenceError|SyntaxError)$/.test(error.name)
    && (row.name !== 'CanonicalOnboardingError' || code === 'customer_legal_identity_already_registered') && /^[A-ZÅÄÖ][\s\S]*\s[\s\S]*[.!?]$/.test(message)
  if (forStaff) return { title: NOT_SAVED, message, technical: false }
  return { title: 'Tekniskt fel', message: `Kunden har inte sparats. Felet ligger inte i det du har fyllt i. Försök igen, och kontakta supporten med referensen om det händer igen. Referens: ${reference}.`, technical: true }
}
