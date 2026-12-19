// lib/customers/poaApiValidity.ts
//
// Optional fullmakt validity sent through the website application API and the
// partner API (owner decision 2026-12-19): the same choice staff make
// (poaValidity.ts), validated on the server. Without it the fullmakt is valid
// from the acceptance day for 12 months, through the day before the same date.
// The database repeats the rule when the row is written
// (gridex_poa_api_validity_v1, migration 20261219420000). Pure.
//
// Owner decision 2026-12-19: a period that has already ended is refused. Ended
// means the resolved last valid day is before today's Stockholm date (a period
// ending today is accepted). The database repeats this against
// (now() at time zone 'Europe/Stockholm')::date (migration 20261219560000).
// The same applies to the default period without a choice: the acceptance day
// and 12 months (defaultPowerOfAttorneyLastValidDay; migration 20261219561000).
//
// Replays keep their idempotency: an API first parses the choice with
// { today: null } (shape and acceptance-day checks only), looks up its stored
// response for the request key, and only for a new request calls
// apiPoaPeriodEnded / assertApiPoaPeriodCurrent.
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import {
  PoaValidityElapsedError,
  PoaValidityInputError,
  normalizePoaValidityChoice,
  resolvePoaValidity,
  type PoaValidityChoice,
  type PoaValidityInput,
} from './poaValidity'
import { defaultPowerOfAttorneyLastValidDay, stockholmToday } from './poaReadiness'

export type PoaApiValidityErrorCode = 'power_of_attorney_validity_invalid' | 'power_of_attorney_validity_elapsed'

export class PoaApiValidityError extends Error {
  constructor(readonly code: PoaApiValidityErrorCode, message: string) {
    super(message)
    this.name = 'PoaApiValidityError'
  }
}

export type PoaApiValidity = { choice: PoaValidityChoice; validFrom: string; validTo: string }

/**
 * Today's Stockholm date; injectable so tests can pin the day. Absent: the
 * current Stockholm date. null: the period is not judged against today here
 * (the caller does it after its idempotency lookup).
 */
export type PoaApiValidityOptions = { today?: string | null }

const ELAPSED_MESSAGE = 'The validity period of the power of attorney has already ended: its last valid day is before today (Europe/Stockholm).'

/** True when a last valid day (YYYY-MM-DD, inclusive) is before `today` (Stockholm). */
export function poaApiLastDayHasEnded(lastValidDay: string, today: string = currentStockholmCalendarDate()): boolean {
  return lastValidDay < today
}

/** The elapsed refusal shared by the website, partner and sync APIs. */
export function poaApiValidityElapsedError(): PoaApiValidityError {
  return new PoaApiValidityError('power_of_attorney_validity_elapsed', ELAPSED_MESSAGE)
}

const VALIDITY_KEYS = new Set(['starts', 'start_date', 'startDate', 'ends', 'months', 'end_date', 'endDate'])

/**
 * Reads the `validity` object of an API fullmakt. Absent (undefined or null)
 * means the default. Accepts snake_case and camelCase dates; anything else
 * that is not a plain object with known keys is refused.
 */
export function readApiPoaValidityInput(value: unknown): PoaValidityInput | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new PoaApiValidityError('power_of_attorney_validity_invalid', 'validity must be an object.')
  }
  const row = value as Record<string, unknown>
  const unknownKey = Object.keys(row).find((key) => !VALIDITY_KEYS.has(key))
  if (unknownKey) throw new PoaApiValidityError('power_of_attorney_validity_invalid', `validity.${unknownKey} is not supported.`)
  const textOrNull = (field: unknown): string | null => {
    if (field === undefined || field === null) return null
    if (typeof field !== 'string') throw new PoaApiValidityError('power_of_attorney_validity_invalid', 'validity dates and modes must be strings.')
    return field
  }
  const months = row.months
  if (months !== undefined && months !== null && typeof months !== 'number' && typeof months !== 'string') {
    throw new PoaApiValidityError('power_of_attorney_validity_invalid', 'validity.months must be a whole number.')
  }
  return {
    starts: textOrNull(row.starts),
    start_date: textOrNull(row.start_date ?? row.startDate),
    ends: textOrNull(row.ends),
    months: months as number | string | null | undefined ?? null,
    end_date: textOrNull(row.end_date ?? row.endDate),
  }
}

/**
 * The frozen choice and the resulting first and last day for a fullmakt
 * accepted at `acceptedAt` (now when absent), or null when no choice was sent.
 * A chosen start may not be before the Stockholm day of the acceptance: the
 * customer approved the period then. A period whose last day is before
 * `options.today` (today in Stockholm when absent) has ended and is refused
 * with power_of_attorney_validity_elapsed. The database applies the same checks.
 */
export function resolveApiPoaValidity(value: unknown, acceptedAt: string | null, options: PoaApiValidityOptions = {}): PoaApiValidity | null {
  const input = readApiPoaValidityInput(value)
  if (!input) return null
  const today = options.today === undefined ? currentStockholmCalendarDate() : options.today
  const accepted = acceptedAt ? new Date(acceptedAt) : null
  const signedOn = accepted && !Number.isNaN(accepted.getTime()) ? stockholmToday(accepted) : today ?? currentStockholmCalendarDate()
  let choice: PoaValidityChoice
  try {
    choice = normalizePoaValidityChoice(input, signedOn)
  } catch (error) {
    if (error instanceof PoaValidityInputError) {
      throw new PoaApiValidityError('power_of_attorney_validity_invalid', `validity is invalid: ${error.message}`)
    }
    throw error
  }
  let resolved: { validFrom: string; validTo: string }
  try {
    resolved = resolvePoaValidity(choice, signedOn)
  } catch (error) {
    if (error instanceof PoaValidityElapsedError) throw poaApiValidityElapsedError()
    throw error
  }
  if (today !== null && poaApiLastDayHasEnded(resolved.validTo, today)) throw poaApiValidityElapsedError()
  return { choice, validFrom: resolved.validFrom, validTo: resolved.validTo }
}

/** Which last valid day of a new API fullmakt has ended. */
export type PoaApiEndedBasis = 'validity' | 'valid_to' | 'default'

/**
 * Whether the period of a new API fullmakt has already ended (its last valid
 * day is before `today` in Stockholm), and by which last day: the resolved
 * choice, else a last day sent as such (the sync's older valid_to), else the
 * default rule from the Stockholm acceptance day (acceptance day and 12
 * months; defaultPowerOfAttorneyLastValidDay). Without an acceptance time the
 * fullmakt is accepted now and cannot have ended. null: not ended.
 */
export function apiPoaPeriodEnded(input: {
  validity: PoaApiValidity | null
  acceptedAt: string | null
  lastValidDay?: string | null
}, today: string = currentStockholmCalendarDate()): PoaApiEndedBasis | null {
  if (input.validity) return poaApiLastDayHasEnded(input.validity.validTo, today) ? 'validity' : null
  if (input.lastValidDay) return poaApiLastDayHasEnded(input.lastValidDay, today) ? 'valid_to' : null
  const defaultLastDay = input.acceptedAt ? defaultPowerOfAttorneyLastValidDay(input.acceptedAt) : null
  return defaultLastDay && poaApiLastDayHasEnded(defaultLastDay, today) ? 'default' : null
}

/** apiPoaPeriodEnded as the shared elapsed refusal. */
export function assertApiPoaPeriodCurrent(input: Parameters<typeof apiPoaPeriodEnded>[0], today?: string): void {
  if (apiPoaPeriodEnded(input, today)) throw poaApiValidityElapsedError()
}
