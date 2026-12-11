import { addCalendarDays, stockholmDateForInstant, stockholmWithdrawalDeadlineDate, strictIsoDate } from '@/lib/time/stockholm'

function isoDate(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

/** Påskdagen (anonymous Gregorian algorithm, Meeus/Jones/Butcher). */
function easterSunday(year: number): string {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return isoDate(year, month, day)
}

/** 0 = söndag, 6 = lördag. */
function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

/** The day in [fromDay, fromDay + 6] of the month that falls on the wanted weekday. */
function weekdayInWeek(year: number, month: number, fromDay: number, wanted: number): string {
  const first = isoDate(year, month, fromDay)
  return addCalendarDays(first, (wanted - weekday(first) + 7) % 7)
}

const cache = new Map<number, ReadonlySet<string>>()

/**
 * Allmänna helgdagar (lag 1989:253) plus the eves that lag (1930:173) 2 § treats
 * the same way (midsommarafton, julafton, nyårsafton), computed for any year.
 * Matches the dated table in lib/ediel/rules/calendar/sfs1930_173.ts for its years.
 */
export function swedishPublicHolidaysAndEves(year: number): ReadonlySet<string> {
  const cached = cache.get(year)
  if (cached) return cached
  const easter = easterSunday(year)
  const midsommarafton = weekdayInWeek(year, 6, 19, 5)
  const days = new Set<string>([
    isoDate(year, 1, 1), // nyårsdagen
    isoDate(year, 1, 6), // trettondedag jul
    addCalendarDays(easter, -2), // långfredagen
    easter, // påskdagen
    addCalendarDays(easter, 1), // annandag påsk
    isoDate(year, 5, 1), // första maj
    addCalendarDays(easter, 39), // Kristi himmelsfärds dag
    addCalendarDays(easter, 49), // pingstdagen
    isoDate(year, 6, 6), // nationaldagen
    midsommarafton,
    addCalendarDays(midsommarafton, 1), // midsommardagen
    weekdayInWeek(year, 10, 31, 6), // alla helgons dag
    isoDate(year, 12, 24), // julafton
    isoDate(year, 12, 25), // juldagen
    isoDate(year, 12, 26), // annandag jul
    isoDate(year, 12, 31), // nyårsafton
  ])
  cache.set(year, days)
  return days
}

/** Vardag enligt lag (1930:173) 2 §: not a Saturday, Sunday, public holiday or equal eve. */
export function isSwedishWeekday(date: string): boolean {
  const day = weekday(date)
  return day !== 0 && day !== 6 && !swedishPublicHolidaysAndEves(Number(date.slice(0, 4))).has(date)
}

function onOrNextSwedishWeekday(date: string): string {
  let cursor = date
  while (!isSwedishWeekday(cursor)) cursor = addCalendarDays(cursor, 1)
  return cursor
}

/**
 * Customer-facing last day (inclusive, Europe/Stockholm) of the 14-day
 * cooling-off period (ångerrätt). Day 14 after the Stockholm signing date
 * (stockholmWithdrawalDeadlineDate) moves to the next weekday when it is a
 * Saturday, Sunday, public holiday, midsommarafton, julafton or nyårsafton
 * (lag (1930:173) om beräkning av lagstadgad tid, 2 §).
 *
 * This is the single place the deadline is decided: the case engine, the
 * lifecycle notification and the signing/application e-mails use it. Holidays
 * are computed for every year, so it never fails on a calendar range.
 * Kept outside lib/time/stockholm.ts, which is part of the Ediel rule edition hash.
 */
export function withdrawalLastDay(input: {
  acceptedAt?: string | Date | null
  storedDeadlineAt?: string | Date | null
}): string | null {
  const dayFourteen = stockholmWithdrawalDeadlineDate(input)
  return dayFourteen ? onOrNextSwedishWeekday(dayFourteen) : null
}

/**
 * The last day to show a customer for a deadline value of any known shape,
 * always moved to the next weekday under lag (1930:173):
 * - a bare date is that day;
 * - an end-of-day instant (23:59:59.999… Swedish time, as assessWithdrawal and
 *   the current signing functions store) is its own Swedish date. The signing
 *   functions do not move a weekend day, so it is moved here; the engine's
 *   value already is a weekday and stays;
 * - any other instant is a legacy stored withdrawal_deadline_at (= accepted_at
 *   + interval '14 days', in UTC) and is mapped back to signing day + 14. Its
 *   own Swedish date can be a day off across a daylight-saving change.
 * Missing or unreadable values give ''.
 */
export function withdrawalLastDayForDisplay(value: string | Date | null | undefined): string {
  if (!value) return ''
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    try {
      return onOrNextSwedishWeekday(strictIsoDate(value.trim()))
    } catch {
      return ''
    }
  }
  const instant = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(instant.getTime())) return ''
  const day = stockholmDateForInstant(instant)
  if (stockholmDateForInstant(new Date(instant.getTime() + 1)) !== day) return onOrNextSwedishWeekday(day)
  return withdrawalLastDay({ storedDeadlineAt: instant }) ?? ''
}
