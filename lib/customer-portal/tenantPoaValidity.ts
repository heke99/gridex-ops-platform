import { ApiInputError } from '@/lib/api/strictRequest'
import { stockholmDayOf, stockholmDayStart } from '@/lib/customers/poaReadiness'

export type PortalPoaBounds = {
  valid_from?: string | null
  valid_to?: string | null
  valid_until?: string | null
  expires_at?: string | null
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function poaReferenceConflict() {
  return new ApiInputError('Fullmakten kan inte återanvändas. Kontrollera referens och signering.',
    'POWER_OF_ATTORNEY_REFERENCE_CONFLICT', 409, 'power_of_attorney')
}

// A date column keeps the leading date. A timestamptz column must receive
// the exact start or exclusive end of the same Swedish calendar day.
export function portalPoaDays(poa: { accepted_at: string; valid_from?: string; valid_to?: string }) {
  const validFrom = clean(poa.valid_from) ?? stockholmDayOf(poa.accepted_at)
  const validTo = clean(poa.valid_to)
  const start = stockholmDayStart(validFrom)
  const end = validTo && stockholmDayStart(validTo) ? stockholmDayStart(validTo, 1) : null
  const invalid = () => new ApiInputError('Kontrollera fullmaktens giltighetsdagar.', 'invalid_date', 422, 'power_of_attorney')
  if (!start || (validTo && (!end || end <= start))) throw invalid()

  const offset = (Date.parse(validFrom + 'T00:00:00Z') - start.getTime()) / 60_000
  if (!Number.isInteger(offset) || offset <= 0 || offset > 14 * 60) throw invalid()
  const pad = (n: number) => String(n).padStart(2, '0')
  const storedFrom = validFrom + 'T00:00:00+' + pad(Math.floor(offset / 60)) + ':' + pad(offset % 60)
  const storedTo = end?.toISOString() ?? null
  const previousDay = (instant: Date) => stockholmDayOf(new Date(instant.getTime() - 1).toISOString())
  if (Date.parse(storedFrom) !== start.getTime() || stockholmDayOf(storedFrom) !== validFrom ||
      previousDay(start) === validFrom || (end && (storedTo?.slice(0, 10) !== validTo ||
        previousDay(end) !== validTo || stockholmDayOf(end.toISOString()) === validTo))) throw invalid()
  return { validFrom, validTo, storedFrom, storedTo }
}

// A scope stores calendar dates. Never round a partial day outwards or
// treat an absent response field as proof of unlimited authorization.
export function verifiedPoaScopeDays(row: PortalPoaBounds, requestedFrom: string | null, requestedTo: string | null) {
  function calendarDay(value: string, end: boolean) {
    if (stockholmDayStart(value)) return value
    // PostgreSQL may preserve microseconds that JS Date would silently discard.
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.0{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) throw poaReferenceConflict()
    const instant = Date.parse(value)
    if (!Number.isFinite(instant)) throw poaReferenceConflict()
    const day = stockholmDayOf(new Date(instant - (end ? 1 : 0)).toISOString())
    if (stockholmDayStart(day, end ? 1 : 0)?.getTime() !== instant) throw poaReferenceConflict()
    return day
  }
  if (!row.valid_from || row.valid_to === undefined || row.valid_until === undefined || row.expires_at === undefined) {
    throw poaReferenceConflict()
  }
  const validFrom = calendarDay(row.valid_from, false)
  const statedEnd = row.valid_to === null ? null : calendarDay(row.valid_to, true)
  if ((requestedFrom !== null && requestedFrom !== validFrom) || requestedTo !== statedEnd) throw poaReferenceConflict()
  let validTo = statedEnd
  for (const bound of [row.valid_until, row.expires_at]) {
    if (bound === null) continue
    const day = calendarDay(bound, true)
    if (validTo === null || day < validTo) validTo = day
  }
  if (validTo !== null && validTo < validFrom) throw poaReferenceConflict()
  return { validFrom, validTo }
}
