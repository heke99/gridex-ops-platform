// Swedish identifiers in one place: personnummer, organisationsnummer and the
// GSRN used as anläggnings-ID (review 2026-12-16, step 13 of the serial plan).
// Person and organisation numbers keep their existing implementation in
// lib/validation/customerFields.ts and are re-exported here; new callers use
// this module.

export {
  canonicalSwedishOrganizationNumber,
  canonicalSwedishPersonalNumber,
  isValidSwedishOrganizationNumber,
  isValidSwedishPersonalNumber,
} from '@/lib/validation/customerFields'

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
