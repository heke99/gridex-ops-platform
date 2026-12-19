// lib/customers/poaValidityStatus.ts
//
// One display rule for a stored fullmakt (owner decision 2026-12-19): staff
// lists, the customer card, the customer portal and the portal API show the
// same first day, last day and status (giltig / kommande / utgången /
// återkallad). Pure: no server or database access. The lifecycle rule itself is
// derivePowerOfAttorneyLifecycleStatus; this file only names its outcome and
// tells an upcoming fullmakt (signed, first day still ahead) apart.
import { derivePowerOfAttorneyLifecycleStatus, stockholmToday } from './poaReadiness'

type Row = Record<string, unknown>

export type PoaValidityState =
  | 'valid'
  | 'upcoming'
  | 'expired'
  | 'revoked'
  | 'replaced'
  | 'not_yet_valid'
  | 'awaiting_signature'
  | 'missing'

export const POA_VALIDITY_STATE_LABELS: Record<PoaValidityState, string> = {
  valid: 'Giltig',
  upcoming: 'Kommande',
  expired: 'Utgången',
  revoked: 'Återkallad',
  replaced: 'Ersatt',
  not_yet_valid: 'Signerad, ännu inte giltig',
  awaiting_signature: 'Inväntar godkännande',
  missing: 'Saknas',
}

export type PoaValidityStatus = {
  state: PoaValidityState
  label: string
  /** First valid Stockholm day, or null. */
  validFrom: string | null
  /** Last valid Stockholm day (inclusive), or null. */
  validUntil: string | null
  /** "2027-01-15 – 2028-01-14", "från 2027-01-15" or "—". */
  periodLabel: string
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** The calendar day of a date or timestamp value, in Stockholm. */
function day(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const trimmed = value.trim()
  if (DATE_ONLY.test(trimmed)) return trimmed
  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? null : stockholmToday(parsed)
}

/** The last valid day: the earliest of valid_to and valid_until; else the day before expires_at. */
function lastDay(poa: Row): string | null {
  const days = [day(poa.valid_to), day(poa.valid_until)].filter((value): value is string => Boolean(value)).sort()
  if (days.length) return days[0]
  if (typeof poa.expires_at === 'string' && poa.expires_at.trim()) {
    const end = new Date(poa.expires_at.trim())
    if (!Number.isNaN(end.getTime())) return stockholmToday(new Date(end.getTime() - 1))
  }
  return null
}

export function poaValidityStatus(poa: Row | null | undefined, now: Date = new Date()): PoaValidityStatus {
  const lifecycle = derivePowerOfAttorneyLifecycleStatus(poa ?? null, { now })
  const validFrom = poa ? day(poa.valid_from) : null
  const validUntil = poa ? lastDay(poa) : null
  let state: PoaValidityState
  switch (lifecycle) {
    case 'valid': case 'expired': case 'revoked': case 'replaced': case 'awaiting_signature': case 'missing':
      state = lifecycle
      break
    default:
      // Signed with a legal acceptance but outside its validity and not ended:
      // upcoming when the first day is still ahead.
      state = validFrom && validFrom > stockholmToday(now) ? 'upcoming' : 'not_yet_valid'
  }
  const periodLabel = validFrom && validUntil ? `${validFrom} – ${validUntil}`
    : validFrom ? `från ${validFrom}` : validUntil ? `till och med ${validUntil}` : '—'
  return { state, label: POA_VALIDITY_STATE_LABELS[state], validFrom, validUntil, periodLabel }
}
