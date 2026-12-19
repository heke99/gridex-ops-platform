// lib/customers/poaApiValidity.ts
//
// Optional fullmakt validity sent through the website application API and the
// partner API (owner decision 2026-12-19): the same choice staff make
// (poaValidity.ts), validated on the server. Without it the fullmakt is valid
// from the acceptance day for 12 months, through the day before the same date.
// The database repeats the rule when the row is written
// (gridex_poa_api_validity_v1, migration 20261219420000). Pure.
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
 * customer approved the period then. The database applies the same check.
 */
export function resolveApiPoaValidity(value: unknown, acceptedAt: string | null): PoaApiValidity | null {
  const input = readApiPoaValidityInput(value)
  if (!input) return null
  const accepted = acceptedAt ? new Date(acceptedAt) : null
  const signedOn = accepted && !Number.isNaN(accepted.getTime()) ? stockholmToday(accepted) : currentStockholmCalendarDate()
  let choice: PoaValidityChoice
  try {
    choice = normalizePoaValidityChoice(input, signedOn)
  } catch (error) {
    if (error instanceof PoaValidityInputError) {
      throw new PoaApiValidityError('power_of_attorney_validity_invalid', `validity is invalid: ${error.message}`)
    }
    throw error
  }
  try {
    const { validFrom, validTo } = resolvePoaValidity(choice, signedOn)
    return { choice, validFrom, validTo }
  } catch (error) {
    if (error instanceof PoaValidityElapsedError) {
      throw new PoaApiValidityError('power_of_attorney_validity_elapsed', 'The chosen last day of the power of attorney has already passed.')
    }
    throw error
  }
}
