import { FACILITY_ID_INPUT_MESSAGES } from '@/lib/identity/gsrn'

export const PORTAL_COMPLETION_CUSTOMER_MISSING_MESSAGE = 'Ditt konto är inte kopplat till ett kundnummer ännu. Koppla ditt kundnummer först.'
export const PORTAL_COMPLETION_EMPTY_MESSAGE = 'Fyll i minst en uppgift'
export const PORTAL_COMPLETION_FAILED_MESSAGE = 'Uppgifterna kunde inte skickas just nu. Försök igen om en stund.'
export const PORTAL_COMPLETION_OWNER_ONLY_MESSAGE = 'Bara kontots ägare kan skicka in nya uppgifter. Be ägaren av kontot att göra det.'
export const PORTAL_COMPLETION_ALREADY_SENT_MESSAGE = 'Formuläret har redan skickats med andra uppgifter. Ladda om sidan innan du skickar nya uppgifter.'
export const PORTAL_COMPLETION_FORBIDDEN_MESSAGE = 'Uppgifterna skickades inte. Ditt konto har inte längre tillgång till kunden eller anläggningen. Logga in igen, eller kontakta kundtjänst.'

const REFUSALS: Record<string, string> = {
  portal_intake_owner_required: PORTAL_COMPLETION_OWNER_ONLY_MESSAGE,
  portal_intake_attempt_conflict: PORTAL_COMPLETION_ALREADY_SENT_MESSAGE,
  portal_intake_customer_forbidden: PORTAL_COMPLETION_FORBIDDEN_MESSAGE,
}

/** Why the database refused the customer's details; an unknown error gets the general text. */
export function portalCompletionRefusalMessage(error: unknown): string {
  const code = String((error as { message?: unknown } | null)?.message ?? '').trim()
  return Object.hasOwn(REFUSALS, code) ? REFUSALS[code] : PORTAL_COMPLETION_FAILED_MESSAGE
}

const ALLOWED_BLOCKED = new Set([
  PORTAL_COMPLETION_ALREADY_SENT_MESSAGE,
  PORTAL_COMPLETION_FORBIDDEN_MESSAGE,
  PORTAL_COMPLETION_CUSTOMER_MISSING_MESSAGE,
  PORTAL_COMPLETION_EMPTY_MESSAGE,
  PORTAL_COMPLETION_FAILED_MESSAGE,
  PORTAL_COMPLETION_OWNER_ONLY_MESSAGE,
  ...FACILITY_ID_INPUT_MESSAGES,
])

export function sanitizePortalCompletionBlockedFlash(
  value: string | null | undefined,
): string {
  const trimmed = String(value ?? '').trim()
  return ALLOWED_BLOCKED.has(trimmed) ? trimmed : PORTAL_COMPLETION_EMPTY_MESSAGE
}
