// Anläggnings-ID and mätpunkts-ID (GSRN). Pure; use it through lib/identity/swedish.ts.

/** The GS1 company prefix of Swedish electricity facility IDs (anläggnings-ID). */
export const SWEDISH_FACILITY_GSRN_PREFIX = '735999'

/** An 18-digit GSRN with spaces and hyphens removed, or null if the shape is wrong. */
export function normalizeGsrn(value: string | null | undefined): string | null {
  const compact = (value ?? '').replace(/[\s-]/g, '')
  return /^\d{18}$/.test(compact) ? compact : null
}

/** GSRN with a valid GS1 mod-10 check digit (weights 3,1,3,1,… from the left). */
export function isValidGsrn(value: string | null | undefined): boolean {
  const gsrn = normalizeGsrn(value)
  if (!gsrn) return false
  const sum = [...gsrn].reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 3 : 1), 0)
  return sum % 10 === 0
}

/** A Swedish anläggnings-ID: a valid GSRN under the Swedish facility prefix. */
export function isValidSwedishFacilityId(value: string | null | undefined): boolean {
  const gsrn = normalizeGsrn(value)
  return gsrn !== null && gsrn.startsWith(SWEDISH_FACILITY_GSRN_PREFIX) && isValidGsrn(gsrn)
}

export type FacilityIdLabel = 'Anläggnings-ID' | 'Mätpunkts-ID'

const numberMessage = (label: FacilityIdLabel) =>
  `${label} ska ha 18 siffror utan mellanslag och rätt kontrollsiffra. Kontrollera numret, eller lämna fältet tomt så hämtas det från nätägaren.`
const characterMessage = (label: FacilityIdLabel) =>
  `${label} får bara innehålla bokstäver, siffror och bindestreck (6–35 tecken).`

/** Every text facilityIdInputIssue can give, for pages that only show known texts. */
export const FACILITY_ID_INPUT_MESSAGES: readonly string[] = (['Anläggnings-ID', 'Mätpunkts-ID'] as const)
  .flatMap((label) => [numberMessage(label), characterMessage(label)])

/**
 * The one check of an ID a person types in or a file carries (plan 4.4). Empty is always allowed: the ID is never
 * required, the grid owner supplies it. A value of digits only is a GSRN and must have 18 digits and the right check
 * digit, so a slip of the finger is caught before a message is sent. A grid owner's own reference with letters is kept
 * as it is. Null when the value may be saved, otherwise the text for the person who typed it.
 */
export function facilityIdInputIssue(value: string | null | undefined, label: FacilityIdLabel = 'Anläggnings-ID'): string | null {
  const text = value?.trim() ?? ''
  if (!text) return null
  if (/^[\d\s-]+$/.test(text)) return !/\s/.test(text) && isValidGsrn(text) ? null : numberMessage(label)
  return /^[A-Za-z0-9-]{6,35}$/.test(text) ? null : characterMessage(label)
}

/** As typed in a form: spaces in an 18-digit ID are removed, everything else is only trimmed. */
export function facilityIdFromInput(value: string | null | undefined): string | null {
  return normalizeGsrn(value) ?? (value?.trim() || null)
}

/** For a form with the stored value filled in: an untouched old value never stops the other fields from being saved. */
export function changedFacilityIdIssue(
  entered: string | null | undefined,
  stored: string | null | undefined,
  label: FacilityIdLabel = 'Anläggnings-ID',
): string | null {
  return (entered?.trim() ?? '') === (stored?.trim() ?? '') ? null : facilityIdInputIssue(entered, label)
}
