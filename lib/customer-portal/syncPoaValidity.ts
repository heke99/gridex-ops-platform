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
// 422 POWER_OF_ATTORNEY_VALIDITY_ELAPSED, whether its last valid day comes from
// validity, from the older valid_to or from the default rule (acceptance day and
// 12 months): ended means the last valid day is before today in Stockholm. The
// database repeats it (20261219560000, 20261219561000). The route judges this
// after its idempotency lookup (syncPoaPeriodEndedError as invalidRequest), so a
// retry of a completed request keeps its stored answer.
import { ApiInputError } from '@/lib/api/strictRequest'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import {
  PoaApiValidityError,
  apiPoaPeriodEnded,
  resolveApiPoaValidity,
  type PoaApiValidity,
  type PoaApiValidityOptions,
} from '@/lib/customers/poaApiValidity'

export const SYNC_POA_VALIDITY_FIELD = 'power_of_attorney.validity'
export const SYNC_POA_VALID_TO_FIELD = 'power_of_attorney.valid_to'
export const SYNC_POA_ACCEPTED_AT_FIELD = 'power_of_attorney.accepted_at'

export type SyncPoaValidityInput = {
  validity?: unknown
  valid_from?: string | null
  valid_to?: string | null
  accepted_at: string
}

const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const ELAPSED_MESSAGE = 'Fullmaktens giltighetstid har redan löpt ut: sista giltighetsdagen är före i dag (svensk tid).'

/**
 * The resolved validity choice of a sync fullmakt, or null without one.
 * options.today null: shape, acceptance-day and agreement checks only (before
 * the idempotency lookup). Otherwise (default: today in Stockholm) an ended
 * period is refused as well (syncPoaPeriodEndedError).
 */
export function resolveSyncPoaValidity(poa: SyncPoaValidityInput, options: PoaApiValidityOptions = {}): PoaApiValidity | null {
  const today = options.today === undefined ? currentStockholmCalendarDate() : options.today
  let resolved: PoaApiValidity | null
  try {
    resolved = resolveApiPoaValidity(poa.validity, poa.accepted_at, { today: null })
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
  if (resolved && ((validFrom && validFrom !== resolved.validFrom) || (validTo && validTo !== resolved.validTo))) {
    throw new ApiInputError(
      `Fullmaktens validity ger perioden ${resolved.validFrom} – ${resolved.validTo}, men valid_from/valid_to anger en annan period. `
        + 'Skicka antingen validity eller valid_from/valid_to, eller samma period i båda.',
      'POWER_OF_ATTORNEY_VALIDITY_INVALID',
      422,
      SYNC_POA_VALIDITY_FIELD,
    )
  }
  if (today !== null) {
    const ended = syncPoaPeriodEndedError(poa, today)
    if (ended) throw ended
  }
  return resolved
}

/**
 * 422 POWER_OF_ATTORNEY_VALIDITY_ELAPSED when the period of this sync fullmakt
 * has already ended: its last valid day (the chosen one, else valid_to, else
 * the default from the Stockholm acceptance day) is before `today` in
 * Stockholm; null otherwise. The choice must already have passed
 * resolveSyncPoaValidity(poa, { today: null }).
 */
export function syncPoaPeriodEndedError(poa: SyncPoaValidityInput, today: string = currentStockholmCalendarDate()): ApiInputError | null {
  const validity = resolveApiPoaValidity(poa.validity, poa.accepted_at, { today: null })
  const validTo = text(poa.valid_to)
  const basis = apiPoaPeriodEnded({ validity, acceptedAt: poa.accepted_at, lastValidDay: validTo && ISO_DATE.test(validTo) ? validTo : null }, today)
  if (!basis) return null
  const field = basis === 'validity' ? SYNC_POA_VALIDITY_FIELD : basis === 'valid_to' ? SYNC_POA_VALID_TO_FIELD : SYNC_POA_ACCEPTED_AT_FIELD
  return new ApiInputError(ELAPSED_MESSAGE, 'POWER_OF_ATTORNEY_VALIDITY_ELAPSED', 422, field)
}
