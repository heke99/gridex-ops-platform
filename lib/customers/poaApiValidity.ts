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
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import {
  PoaValidityElapsedError,
  PoaValidityInputError,
  normalizePoaValidityChoice,
  resolvePoaValidity,
  type PoaValidityChoice,
  type PoaValidityInput,
} from './poaValidity'
import { stockholmToday } from './poaReadiness'

export type PoaApiValidityErrorCode = 'power_of_attorney_validity_invalid' | 'power_of_attorney_validity_elapsed'

export class PoaApiValidityError extends Error {
  constructor(readonly code: PoaApiValidityErrorCode, message: string) {
    super(message)
    this.name = 'PoaApiValidityError'
  }
}

export type PoaApiValidity = { choice: PoaValidityChoice; validFrom: string; validTo: string }

/** Today's Stockholm date; injectable so tests can pin the day. */
export type PoaApiValidityOptions = { today?: string }

const ELAPSED_MESSAGE = 'The chosen last day of the power of attorney has already passed.'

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
  const today = options.today ?? currentStockholmCalendarDate()
  const accepted = acceptedAt ? new Date(acceptedAt) : null
  const signedOn = accepted && !Number.isNaN(accepted.getTime()) ? stockholmToday(accepted) : today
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
  if (poaApiLastDayHasEnded(resolved.validTo, today)) throw poaApiValidityElapsedError()
  return { choice, validFrom: resolved.validFrom, validTo: resolved.validTo }
}
