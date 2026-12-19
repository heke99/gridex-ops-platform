// lib/customer-portal/syncPoaValidity.ts
//
// The optional fullmakt validity of POST /api/v1/customer/sync (owner decision
// 2026-12-19): the same `validity` object and the same server-side rule as the
// website and partner APIs (poaApiValidity.ts), judged against the Stockholm
// day of power_of_attorney.accepted_at. Errors use the sync's upper-case codes
// (422 POWER_OF_ATTORNEY_VALIDITY_INVALID / _ELAPSED). The older valid_from and
// valid_to keep working; sent together with a validity they must be exactly the
// resolved period, otherwise the request is refused rather than one of them
// silently chosen. The database repeats the check (20261219510000). Pure.
//
// Owner decision 2026-12-19: a period that has already ended is refused with
// 422 POWER_OF_ATTORNEY_VALIDITY_ELAPSED, whether it comes from validity or
// from the older valid_to: ended means the last valid day is before today in
// Stockholm. The database repeats it (20261219560000).
import { ApiInputError } from '@/lib/api/strictRequest'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import {
  PoaApiValidityError,
  poaApiLastDayHasEnded,
  resolveApiPoaValidity,
  type PoaApiValidity,
  type PoaApiValidityOptions,
} from '@/lib/customers/poaApiValidity'

export const SYNC_POA_VALIDITY_FIELD = 'power_of_attorney.validity'
export const SYNC_POA_VALID_TO_FIELD = 'power_of_attorney.valid_to'

export type SyncPoaValidityInput = {
  validity?: unknown
  valid_from?: string | null
  valid_to?: string | null
  accepted_at: string
}

const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const ELAPSED_MESSAGE = 'Fullmaktens valda sista giltighetsdag har redan passerat.'

export function resolveSyncPoaValidity(poa: SyncPoaValidityInput, options: PoaApiValidityOptions = {}): PoaApiValidity | null {
  const today = options.today ?? currentStockholmCalendarDate()
  let resolved: PoaApiValidity | null
  try {
    resolved = resolveApiPoaValidity(poa.validity, poa.accepted_at, { today })
  } catch (error) {
    if (!(error instanceof PoaApiValidityError)) throw error
    throw new ApiInputError(
      error.code === 'power_of_attorney_validity_elapsed'
        ? ELAPSED_MESSAGE
        : `Fullmaktens giltighet är ogiltig. ${error.message.replace(/^validity is invalid: /, '')}`,
      error.code.toUpperCase(),
      422,
      SYNC_POA_VALIDITY_FIELD,
    )
  }
  const validFrom = text(poa.valid_from)
  const validTo = text(poa.valid_to)
  if (!resolved) {
    // The older fields: a sent last day before today in Stockholm has ended.
    if (validTo && ISO_DATE.test(validTo) && poaApiLastDayHasEnded(validTo, today)) {
      throw new ApiInputError(ELAPSED_MESSAGE, 'POWER_OF_ATTORNEY_VALIDITY_ELAPSED', 422, SYNC_POA_VALID_TO_FIELD)
    }
    return null
  }
  if ((validFrom && validFrom !== resolved.validFrom) || (validTo && validTo !== resolved.validTo)) {
    throw new ApiInputError(
      `Fullmaktens validity ger perioden ${resolved.validFrom} – ${resolved.validTo}, men valid_from/valid_to anger en annan period. `
        + 'Skicka antingen validity eller valid_from/valid_to, eller samma period i båda.',
      'POWER_OF_ATTORNEY_VALIDITY_INVALID',
      422,
      SYNC_POA_VALIDITY_FIELD,
    )
  }
  return resolved
}
