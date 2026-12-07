// Helgflytt enligt lag (1930:173) om beräkning av lagstadgad tid, 2 §:
// "Infaller den tid … på en söndag, annan allmän helgdag, lördag, midsommarafton,
// julafton eller nyårsafton, får åtgärden vidtas nästa vardag."
// Allmänna helgdagar enligt lag (1989:253) om allmänna helgdagar.
//
// Detta är det ENDA stället i registret som avgör helgflytt. Tabellen är daterad
// data för 2026–2030 och granskas som diff; datum utanför tabellen ger fel
// (fail closed) i stället för en gissning.

import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import type { IsoDatum } from '../defineRule'

export type DagTyp = 'allmän helgdag' | 'midsommarafton' | 'julafton' | 'nyårsafton'

export const KALENDER_FORSTA_AR = 2026
export const KALENDER_SISTA_AR = 2030

const DAGAR: ReadonlyArray<readonly [IsoDatum, string]> = [
  ['2026-01-01', 'nyårsdagen'],
  ['2026-01-06', 'trettondedag jul'],
  ['2026-04-03', 'långfredagen'],
  ['2026-04-05', 'påskdagen'],
  ['2026-04-06', 'annandag påsk'],
  ['2026-05-01', 'första maj'],
  ['2026-05-14', 'Kristi himmelsfärds dag'],
  ['2026-05-24', 'pingstdagen'],
  ['2026-06-06', 'nationaldagen'],
  ['2026-06-19', 'midsommarafton'],
  ['2026-06-20', 'midsommardagen'],
  ['2026-10-31', 'alla helgons dag'],
  ['2026-12-24', 'julafton'],
  ['2026-12-25', 'juldagen'],
  ['2026-12-26', 'annandag jul'],
  ['2026-12-31', 'nyårsafton'],
  ['2027-01-01', 'nyårsdagen'],
  ['2027-01-06', 'trettondedag jul'],
  ['2027-03-26', 'långfredagen'],
  ['2027-03-28', 'påskdagen'],
  ['2027-03-29', 'annandag påsk'],
  ['2027-05-01', 'första maj'],
  ['2027-05-06', 'Kristi himmelsfärds dag'],
  ['2027-05-16', 'pingstdagen'],
  ['2027-06-06', 'nationaldagen'],
  ['2027-06-25', 'midsommarafton'],
  ['2027-06-26', 'midsommardagen'],
  ['2027-11-06', 'alla helgons dag'],
  ['2027-12-24', 'julafton'],
  ['2027-12-25', 'juldagen'],
  ['2027-12-26', 'annandag jul'],
  ['2027-12-31', 'nyårsafton'],
  ['2028-01-01', 'nyårsdagen'],
  ['2028-01-06', 'trettondedag jul'],
  ['2028-04-14', 'långfredagen'],
  ['2028-04-16', 'påskdagen'],
  ['2028-04-17', 'annandag påsk'],
  ['2028-05-01', 'första maj'],
  ['2028-05-25', 'Kristi himmelsfärds dag'],
  ['2028-06-04', 'pingstdagen'],
  ['2028-06-06', 'nationaldagen'],
  ['2028-06-23', 'midsommarafton'],
  ['2028-06-24', 'midsommardagen'],
  ['2028-11-04', 'alla helgons dag'],
  ['2028-12-24', 'julafton'],
  ['2028-12-25', 'juldagen'],
  ['2028-12-26', 'annandag jul'],
  ['2028-12-31', 'nyårsafton'],
  ['2029-01-01', 'nyårsdagen'],
  ['2029-01-06', 'trettondedag jul'],
  ['2029-03-30', 'långfredagen'],
  ['2029-04-01', 'påskdagen'],
  ['2029-04-02', 'annandag påsk'],
  ['2029-05-01', 'första maj'],
  ['2029-05-10', 'Kristi himmelsfärds dag'],
  ['2029-05-20', 'pingstdagen'],
  ['2029-06-06', 'nationaldagen'],
  ['2029-06-22', 'midsommarafton'],
  ['2029-06-23', 'midsommardagen'],
  ['2029-11-03', 'alla helgons dag'],
  ['2029-12-24', 'julafton'],
  ['2029-12-25', 'juldagen'],
  ['2029-12-26', 'annandag jul'],
  ['2029-12-31', 'nyårsafton'],
  ['2030-01-01', 'nyårsdagen'],
  ['2030-01-06', 'trettondedag jul'],
  ['2030-04-19', 'långfredagen'],
  ['2030-04-21', 'påskdagen'],
  ['2030-04-22', 'annandag påsk'],
  ['2030-05-01', 'första maj'],
  ['2030-05-30', 'Kristi himmelsfärds dag'],
  ['2030-06-06', 'nationaldagen'],
  ['2030-06-09', 'pingstdagen'],
  ['2030-06-21', 'midsommarafton'],
  ['2030-06-22', 'midsommardagen'],
  ['2030-11-02', 'alla helgons dag'],
  ['2030-12-24', 'julafton'],
  ['2030-12-25', 'juldagen'],
  ['2030-12-26', 'annandag jul'],
  ['2030-12-31', 'nyårsafton'],
]

const AFTNAR = new Set<string>(['midsommarafton', 'julafton', 'nyårsafton'])
const NAMN = new Map<string, string>(DAGAR)

function addDays(datum: IsoDatum, days: number): IsoDatum {
  return addCalendarDays(datum, days) as IsoDatum
}

/** 0 = söndag, 6 = lördag. */
function weekday(datum: IsoDatum): number {
  return new Date(`${datum}T00:00:00Z`).getUTCDay()
}

function assertInomKalender(datum: string): IsoDatum {
  let valid: IsoDatum
  try {
    valid = strictIsoDate(datum) as IsoDatum
  } catch {
    throw new Error(`ediel_rule_invalid_date:${datum}`)
  }
  const year = Number(valid.slice(0, 4))
  if (year < KALENDER_FORSTA_AR || year > KALENDER_SISTA_AR) {
    throw new Error(`ediel_calendar_out_of_range:${datum}`)
  }
  return valid
}

/** Namn och typ för en helgdag eller likställd afton, annars null. */
export function helgdag(datum: string): { namn: string; typ: DagTyp } | null {
  const namn = NAMN.get(assertInomKalender(datum))
  if (!namn) return null
  return { namn, typ: AFTNAR.has(namn) ? (namn as DagTyp) : 'allmän helgdag' }
}

/** Vardag enligt 2 §: inte lördag, söndag, allmän helgdag eller likställd afton. */
export function isBusinessDay(datum: string): boolean {
  const day = weekday(assertInomKalender(datum))
  return day !== 0 && day !== 6 && helgdag(datum) === null
}

/** Första vardagen efter datum (datum självt räknas inte). */
export function nextBusinessDay(datum: string): IsoDatum {
  let cursor = addDays(assertInomKalender(datum), 1)
  while (!isBusinessDay(cursor)) cursor = addDays(cursor, 1)
  return cursor
}

/** Helgflytt: datum om det är en vardag, annars nästa vardag. */
export function shiftToBusinessDay(datum: string): IsoDatum {
  const valid = assertInomKalender(datum)
  return isBusinessDay(valid) ? valid : nextBusinessDay(valid)
}

/** Lägger till ett antal vardagar. 0 ger datum oförändrat. */
export function addBusinessDays(datum: string, days: number): IsoDatum {
  if (!Number.isInteger(days) || days < 0) throw new Error(`ediel_calendar_invalid_days:${days}`)
  let cursor = assertInomKalender(datum)
  for (let remaining = days; remaining > 0; remaining -= 1) cursor = nextBusinessDay(cursor)
  return cursor
}
