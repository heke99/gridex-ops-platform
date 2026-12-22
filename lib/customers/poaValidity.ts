// How long a fullmakt is valid, as chosen by staff when they send a contract
// with a fullmakt or a separate fullmakt signing link (owner decision
// 2026-12-19). Pure: shared by the server actions, the staff forms, the public
// signing pages and the tests. The database repeats every rule
// (gridex_poa_validity_choice_v1 / gridex_poa_validity_resolve_v1, migration
// 20261222260000) and is the authority; this file gives the same answer early
// and renders the text the customer reads.
//
// * Start: the signing day (default) or a chosen Stockholm date that is not in
//   the past. A chosen start never makes the fullmakt valid before it is
//   signed: if the customer signs later, it is valid from the signing day.
// * End: a number of months (1–36, default 12) or a chosen last day. A number
//   of months ends the day before the same date that many months later
//   (2027-01-15 + 12 months -> last day 2028-01-14), the rule the signing
//   functions already used. A chosen last day is after the start and at most
//   36 months after it.
import { z } from 'zod'
import { addCalendarDays, currentStockholmCalendarDate } from '@/lib/time/stockholm'

export const POA_VALIDITY_SCHEMA = 'gridex_poa_validity_choice_v1'
export const POA_VALIDITY_DEFAULT_MONTHS = 12
export const POA_VALIDITY_MAX_MONTHS = 36

export type PoaValidityChoice = {
  schema: typeof POA_VALIDITY_SCHEMA
  starts: 'on_signing' | 'fixed_date'
  start_date: string | null
  ends: 'months' | 'end_date'
  months: number | null
  end_date: string | null
}

export const DEFAULT_POA_VALIDITY: PoaValidityChoice = Object.freeze({
  schema: POA_VALIDITY_SCHEMA, starts: 'on_signing', start_date: null, ends: 'months', months: POA_VALIDITY_DEFAULT_MONTHS, end_date: null,
}) as PoaValidityChoice

export class PoaValidityInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PoaValidityInputError'
  }
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

function isCalendarDate(value: string): boolean {
  const match = ISO_DATE.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day
}

/** PostgreSQL `date + interval 'n months'`: the same day number, or the last day of a shorter month. */
export function addCalendarMonths(isoDate: string, months: number): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  const index = month - 1 + months
  const targetYear = year + Math.floor(index / 12), targetMonth = ((index % 12) + 12) % 12 + 1
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate()
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`
}

/** Last valid day (inclusive) of a fullmakt that starts `start` and runs `months` months. */
export function lastDayAfterMonths(start: string, months: number): string {
  return addCalendarDays(addCalendarMonths(start, months), -1)
}

const blank = (value: unknown) => value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
const optionalText = z.preprocess((value) => blank(value) ? null : typeof value === 'string' ? value.trim() : value, z.string().nullable())

const rawChoice = z.object({
  starts: z.preprocess((value) => blank(value) ? 'on_signing' : value, z.enum(['on_signing', 'fixed_date'])),
  start_date: optionalText,
  ends: z.preprocess((value) => blank(value) ? 'months' : value, z.enum(['months', 'end_date'])),
  months: z.preprocess((value) => blank(value) ? null : typeof value === 'string' ? Number(value.trim()) : value, z.unknown()),
  end_date: optionalText,
})

export type PoaValidityInput = {
  starts?: string | null
  start_date?: string | null
  ends?: string | null
  months?: number | string | null
  end_date?: string | null
}

/**
 * Validates the staff choice against the Stockholm date it is sent on and
 * returns the frozen form. Missing fields mean the default (signing day, 12
 * months). Errors are short Swedish messages for the form.
 */
export function normalizePoaValidityChoice(input: PoaValidityInput | null | undefined, today: string = currentStockholmCalendarDate()): PoaValidityChoice {
  const parsed = rawChoice.safeParse(input ?? {})
  if (!parsed.success) throw new PoaValidityInputError('Välj när fullmakten börjar gälla och hur länge den gäller.')
  const value = parsed.data
  let startDate: string | null = null
  if (value.starts === 'fixed_date') {
    if (!value.start_date || !isCalendarDate(value.start_date)) throw new PoaValidityInputError('Ange startdatum som ÅÅÅÅ-MM-DD.')
    if (value.start_date < today) throw new PoaValidityInputError('Startdatumet kan inte ligga bakåt i tiden.')
    startDate = value.start_date
  }
  const base = startDate ?? today
  if (value.ends === 'months') {
    const months = value.months ?? POA_VALIDITY_DEFAULT_MONTHS
    if (typeof months !== 'number' || !Number.isInteger(months) || months < 1 || months > POA_VALIDITY_MAX_MONTHS) {
      throw new PoaValidityInputError(`Ange antal månader mellan 1 och ${POA_VALIDITY_MAX_MONTHS}.`)
    }
    return { schema: POA_VALIDITY_SCHEMA, starts: value.starts, start_date: startDate, ends: 'months', months, end_date: null }
  }
  if (!value.end_date || !isCalendarDate(value.end_date)) throw new PoaValidityInputError('Ange slutdatum som ÅÅÅÅ-MM-DD.')
  if (value.end_date <= base) throw new PoaValidityInputError('Slutdatumet måste ligga efter startdagen.')
  if (value.end_date > lastDayAfterMonths(base, POA_VALIDITY_MAX_MONTHS)) {
    throw new PoaValidityInputError(`Fullmakten kan gälla högst ${POA_VALIDITY_MAX_MONTHS} månader.`)
  }
  return { schema: POA_VALIDITY_SCHEMA, starts: value.starts, start_date: startDate, ends: 'end_date', months: null, end_date: value.end_date }
}

export const POA_VALIDITY_FIELDS = [
  'poa_validity_starts', 'poa_validity_start_date', 'poa_validity_ends', 'poa_validity_months', 'poa_validity_end_date',
] as const
export type PoaValidityField = (typeof POA_VALIDITY_FIELDS)[number]

/** Reads FormData fields poa_validity_starts, _start_date, _ends, _months, _end_date. */
export function poaValidityInputFromForm(formData: FormData): PoaValidityInput {
  const field = (name: string) => {
    const value = formData.get(`poa_validity_${name}`)
    return typeof value === 'string' ? value : null
  }
  return { starts: field('starts'), start_date: field('start_date'), ends: field('ends'), months: field('months'), end_date: field('end_date') }
}

/**
 * A stored choice as frozen by the database. A link created before the choice
 * existed stored {months: 12, starts: 'on_acceptance'}; that reads as the
 * default. Anything else unreadable is null (the caller shows no claim).
 */
export function storedPoaValidityChoice(value: unknown): PoaValidityChoice | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (row.schema === undefined && row.starts === 'on_acceptance') {
    const months = typeof row.months === 'number' ? row.months : POA_VALIDITY_DEFAULT_MONTHS
    return { ...DEFAULT_POA_VALIDITY, months }
  }
  if (row.schema !== POA_VALIDITY_SCHEMA) return null
  const starts = row.starts === 'fixed_date' ? 'fixed_date' : row.starts === 'on_signing' ? 'on_signing' : null
  const ends = row.ends === 'end_date' ? 'end_date' : row.ends === 'months' ? 'months' : null
  const startDate = typeof row.start_date === 'string' && isCalendarDate(row.start_date) ? row.start_date : null
  const endDate = typeof row.end_date === 'string' && isCalendarDate(row.end_date) ? row.end_date : null
  const months = typeof row.months === 'number' && Number.isInteger(row.months) ? row.months : null
  if (!starts || !ends || (starts === 'fixed_date') !== Boolean(startDate)) return null
  if (ends === 'months' ? !months || endDate : !endDate || months) return null
  return { schema: POA_VALIDITY_SCHEMA, starts, start_date: startDate, ends, months, end_date: endDate }
}

/** The last valid day when it does not depend on the signing day, else null. */
export function poaValidityFixedEnd(choice: PoaValidityChoice): string | null {
  if (choice.ends === 'end_date') return choice.end_date
  return choice.start_date ? lastDayAfterMonths(choice.start_date, choice.months ?? POA_VALIDITY_DEFAULT_MONTHS) : null
}

export class PoaValidityElapsedError extends Error {
  constructor() {
    super('poa_validity_elapsed')
    this.name = 'PoaValidityElapsedError'
  }
}

/**
 * The stored valid_from/valid_to for a fullmakt signed on `signedOn`
 * (Stockholm date). Mirrors gridex_poa_validity_resolve_v1.
 */
export function resolvePoaValidity(choice: PoaValidityChoice | null, signedOn: string): { validFrom: string; validTo: string } {
  const value = choice ?? DEFAULT_POA_VALIDITY
  const validFrom = value.start_date && value.start_date > signedOn ? value.start_date : signedOn
  const validTo = poaValidityFixedEnd(value) ?? lastDayAfterMonths(signedOn, value.months ?? POA_VALIDITY_DEFAULT_MONTHS)
  if (validTo < validFrom) throw new PoaValidityElapsedError()
  return { validFrom, validTo }
}

const monthsText = (months: number) => `${months} ${months === 1 ? 'månad' : 'månader'}`

/** The sentence the customer reads in the fullmakt before signing. */
export function poaValidityCustomerText(choice: PoaValidityChoice | null): string {
  const value = choice ?? DEFAULT_POA_VALIDITY
  if (!value.start_date) {
    return value.ends === 'end_date'
      ? `Fullmakten gäller från den dag du signerar till och med ${value.end_date}.`
      : `Fullmakten gäller i ${monthsText(value.months ?? POA_VALIDITY_DEFAULT_MONTHS)} från godkännandet, till och med dagen före samma datum.`
  }
  return `Fullmakten gäller från och med ${value.start_date} till och med ${poaValidityFixedEnd(value)}. `
    + 'Signerar du senare än startdagen gäller den från den dag du signerar.'
}

/**
 * The period of a signed fullmakt in the words of its PDF and confirmation
 * e-mail (owner decision 2026-12-19). `choice` is the validity frozen at
 * signing; `byDefaultRule` marks an end date set by the 12-month default rule
 * (no choice was recorded). When the fullmakt starts on the signing day and the
 * end was counted in months from it, the sentence says so and names both
 * dates; otherwise it names the chosen first and last day.
 */
export function poaValidityPeriodText(input: {
  validFrom: string | null
  validTo: string | null
  choice?: PoaValidityChoice | null
  byDefaultRule?: boolean
}): string {
  const { validFrom, validTo, choice } = input
  if (!validFrom && !validTo) return ''
  if (!validTo) return `Fullmakten gäller från och med ${validFrom}. Ingen sista giltighetsdag angavs vid godkännandet.`
  const counted = choice ? choice.starts === 'on_signing' && choice.ends === 'months' : input.byDefaultRule === true
  if (counted) {
    const months = choice?.months ?? POA_VALIDITY_DEFAULT_MONTHS
    return `Fullmakten gäller i ${monthsText(months)} från godkännandet, till och med dagen före samma datum `
      + `(${validFrom ? `från och med ${validFrom} ` : ''}till och med ${validTo}).`
  }
  if (!validFrom) return `Fullmakten gäller till och med ${validTo}.`
  return `Fullmakten gäller från och med ${validFrom} till och med ${validTo}.`
}

/** Short label for staff lists. */
export function poaValidityStaffLabel(choice: PoaValidityChoice | null): string {
  const value = choice ?? DEFAULT_POA_VALIDITY
  const start = value.start_date ? `från ${value.start_date}` : 'från signeringsdagen'
  const end = value.ends === 'end_date' ? `till och med ${value.end_date}` : monthsText(value.months ?? POA_VALIDITY_DEFAULT_MONTHS)
  return `${start}, ${end}`
}

const ERRORS: Record<string, string> = {
  poa_validity_invalid: 'Välj när fullmakten börjar gälla och hur länge den gäller.',
  poa_validity_start_in_past: 'Startdatumet kan inte ligga bakåt i tiden.',
  poa_validity_months_invalid: `Ange antal månader mellan 1 och ${POA_VALIDITY_MAX_MONTHS}.`,
  poa_validity_end_before_start: 'Slutdatumet måste ligga efter startdagen.',
  poa_validity_too_long: `Fullmakten kan gälla högst ${POA_VALIDITY_MAX_MONTHS} månader.`,
  poa_validity_elapsed: 'Fullmaktens giltighetstid har redan passerat. Skicka en ny länk med ny giltighetstid.',
  poa_validity_conflict: 'Länken skickades redan med en annan giltighetstid. Ladda om sidan.',
}

/** Staff-safe text for a database validity refusal, or null when the code is not one. */
export function poaValidityErrorMessage(code: string | null | undefined): string | null {
  return code ? ERRORS[code] ?? null : null
}
