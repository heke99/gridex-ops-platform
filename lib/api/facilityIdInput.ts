import { ApiInputError } from '@/lib/api/strictRequest'
import { facilityIdFromInput, facilityIdInputIssue, type FacilityIdLabel } from '@/lib/identity/gsrn'

const CODES: Record<FacilityIdLabel, string> = {
  'Anläggnings-ID': 'invalid_facility_id',
  'Mätpunkts-ID': 'invalid_metering_point_id',
}

/**
 * 422 for the first facility or metering point id of a request that cannot be right (wrong check
 * digit or length). An empty id is always allowed: the grid owner supplies it.
 */
export function facilityIdRequestError(
  inputs: ReadonlyArray<{ value: unknown; field: string; label?: FacilityIdLabel }>,
): ApiInputError | undefined {
  for (const { value, field, label = 'Anläggnings-ID' } of inputs) {
    if (value === undefined || value === null) continue
    const issue = facilityIdInputIssue(facilityIdFromInput(String(value)), label)
    if (issue) return new ApiInputError(issue, CODES[label], 422, field)
  }
  return undefined
}
