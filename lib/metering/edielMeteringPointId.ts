import { isValidGsrn, normalizeGsrn } from '@/lib/identity/swedish'

// Nätägarens svar kopplas till mätpunkten genom ediel_metering_point_id.
// Alla vägar som skapar eller ändrar en mätpunkt bestämmer fältet här.

export const METERING_POINT_CHECK_DIGIT_MESSAGE = 'Kontrollera mätpunkts-id. Sista siffran stämmer inte.'
export const METERING_POINT_ID_IN_USE_MESSAGE =
  'Mätpunkts-id kan inte ändras medan ett leverantörsbyte pågår. Avsluta eller återkalla bytet först.'

/** Byten där det gamla id:t redan kan stå i ett meddelande till nätägaren. */
export const SWITCH_STATUSES_USING_METERING_POINT_ID = [
  'prepared', 'submitted', 'accepted', 'cancellation_requested', 'cancellation_sent', 'manual_followup_required',
] as const

type StoredPoint = { meter_point_id?: string | null; ediel_metering_point_id?: string | null }

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/**
 * Arton siffror med rätt kontrollsiffra ger fältets värde. Andra id får inget värde.
 * Två olika giltiga id på anläggningen och mätpunkten är en motsägelse och binds inte.
 */
export function edielMeteringPointId(value: string | null | undefined, facilityId?: string | null): string | null {
  if (!isValidGsrn(value)) return null
  const id = normalizeGsrn(value)
  return isValidGsrn(facilityId) && normalizeGsrn(facilityId) !== id ? null : id
}

/** Bara ett id med arton siffror har en kontrollsiffra att pröva. */
export function hasWrongCheckDigit(value: unknown): boolean {
  const id = typeof value === 'string' ? value : null
  return normalizeGsrn(id) !== null && !isValidGsrn(id)
}

/** Ett oförändrat felaktigt id stoppar inte andra ändringar på kundkortet. */
export function changedIdProblem(next: string | null | undefined, before?: string | null): string | null {
  return hasWrongCheckDigit(next) && text(next) !== text(before) ? METERING_POINT_CHECK_DIGIT_MESSAGE : null
}

export function assertChangedIdCheckDigit(next: string | null | undefined, before?: string | null): void {
  const problem = changedIdProblem(next, before)
  if (problem) throw new Error(problem)
}

/**
 * Fältets ändring för en ny eller befintlig mätpunkt. Ett tomt fält fylls.
 * Ett sparat värde ändras bara när mätpunktens eget id ändras.
 */
export function edielMeteringPointIdChange(
  nextMeterPointId: string | null | undefined,
  before?: StoredPoint | null,
  facilityId?: string | null,
): { ediel_metering_point_id?: string | null } {
  const next = edielMeteringPointId(nextMeterPointId, facilityId)
  const stored = text(before?.ediel_metering_point_id)
  if (!stored) return next ? { ediel_metering_point_id: next } : {}
  if (stored === next || text(before?.meter_point_id) === text(nextMeterPointId)) return {}
  return { ediel_metering_point_id: next }
}
