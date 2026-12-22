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
  normalizeSwedishIdentityNumber,
} from '@/lib/validation/customerFields'

export {
  changedFacilityIdIssue,
  FACILITY_ID_INPUT_MESSAGES,
  facilityIdFromInput,
  facilityIdInputIssue,
  isValidGsrn,
  isValidSwedishFacilityId,
  normalizeGsrn,
  SWEDISH_FACILITY_GSRN_PREFIX,
} from '@/lib/identity/gsrn'
