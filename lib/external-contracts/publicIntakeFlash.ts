import { FACILITY_ID_INPUT_MESSAGES } from '@/lib/identity/gsrn'

export const EXTERNAL_CONTRACT_SUCCESS_CREATED_MESSAGE =
  'Tack. Din ansökan är mottagen. Inget avtal har ingåtts. Vi går igenom dina uppgifter och återkommer till dig.'
export const EXTERNAL_CONTRACT_SUCCESS_NEEDS_REVIEW_MESSAGE =
  'Tack. Din ansökan är mottagen. Inget avtal har ingåtts. Vi behöver kontrollera några uppgifter och återkommer till dig.'
export const EXTERNAL_CONTRACT_GENERIC_ERROR_MESSAGE = 'Ansökan kunde inte tas emot. Försök igen eller kontakta bolaget.'
export const EXTERNAL_CONTRACT_OFFER_INCOMPLETE_MESSAGE =
  'Det valda avtalet kan inte tecknas just nu. Välj ett annat avtal eller kontakta oss.'
export const EXTERNAL_CONTRACT_OFFER_UNAVAILABLE_MESSAGE =
  'Det valda avtalet är inte tillgängligt idag.'
export const EXTERNAL_CONTRACT_COMPANY_NOT_FOUND_MESSAGE =
  'Bolaget hittades inte. Kontrollera länken till avtalsformuläret.'
export const EXTERNAL_CONTRACT_COMPANY_CLOSED_MESSAGE =
  'Bolaget tar inte emot nya ansökningar just nu.'
export const EXTERNAL_CONTRACT_COMPANY_UNKNOWN_MESSAGE =
  'Det gick inte att hämta uppgifter om bolaget just nu. Försök igen om en stund.'
export const EXTERNAL_CONTRACT_TOO_MANY_MESSAGE =
  'Det har kommit många ansökningar från samma nätverk den senaste timmen. Vänta en stund och försök igen, eller kontakta bolaget.'

const ALLOWED_SUCCESS = new Set([
  EXTERNAL_CONTRACT_SUCCESS_CREATED_MESSAGE,
  EXTERNAL_CONTRACT_SUCCESS_NEEDS_REVIEW_MESSAGE,
])

const ALLOWED_ERROR = new Set([
  EXTERNAL_CONTRACT_GENERIC_ERROR_MESSAGE,
  EXTERNAL_CONTRACT_OFFER_INCOMPLETE_MESSAGE,
  EXTERNAL_CONTRACT_OFFER_UNAVAILABLE_MESSAGE,
  EXTERNAL_CONTRACT_COMPANY_NOT_FOUND_MESSAGE,
  EXTERNAL_CONTRACT_COMPANY_CLOSED_MESSAGE,
  EXTERNAL_CONTRACT_TOO_MANY_MESSAGE,
  ...FACILITY_ID_INPUT_MESSAGES,
])

export function externalContractErrorFlash(error: unknown): string {
  const message =
    error instanceof Error ? String(error.message ?? '').trim() : ''
  return ALLOWED_ERROR.has(message) ? message : EXTERNAL_CONTRACT_GENERIC_ERROR_MESSAGE
}

export function sanitizeExternalContractFlash(
  status: string | null | undefined,
  message: string | null | undefined,
): { status: 'success' | 'error'; message: string } | null {
  const normalizedStatus = String(status ?? '').trim()
  const trimmed = String(message ?? '').trim()
  if (!trimmed) return null

  if (normalizedStatus === 'success') {
    return ALLOWED_SUCCESS.has(trimmed)
      ? { status: 'success', message: trimmed }
      : null
  }

  if (normalizedStatus === 'error') {
    return {
      status: 'error',
      message: ALLOWED_ERROR.has(trimmed)
        ? trimmed
        : EXTERNAL_CONTRACT_GENERIC_ERROR_MESSAGE,
    }
  }

  return null
}
