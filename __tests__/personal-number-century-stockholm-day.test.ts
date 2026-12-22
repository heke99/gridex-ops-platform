// Plan 13 row 19v: canonicalSwedishPersonalNumber chose the century of a
// 10-digit personnummer from the UTC date. Between Stockholm midnight and
// 01:00 (winter) or 02:00 (summer) a person born on the Stockholm day itself
// got the previous century (the birth date looked like "tomorrow"), unlike the
// SQL key customers.legal_identity_key (gridex_swedish_legal_identity_v1 with
// the Stockholm date, used for matching since 20261224451000) and its
// TypeScript twin normalizeSwedishIdentityNumber. The century now follows the
// Stockholm date. Every other input keeps its result: shown against the
// previous implementation over a grid of inputs and instants: only a birth on
// the Stockholm day, in that window, changes (by exactly one century).
// All identity numbers are synthetic.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { canonicalSwedishPersonalNumber, normalizeSwedishIdentityNumber } from '@/lib/validation/customerFields'
import { canonicalSwedishPersonalNumber as reexported } from '@/lib/identity/swedish'
import { currentStockholmCalendarDate, stockholmLocalToUtc } from '@/lib/time/stockholm'

/** 10 digits YYMMDDNNN + Luhn check digit. */
function withCheckDigit(nine: string): string {
  let sum = 0
  for (let index = 0; index < 9; index += 1) {
    const doubled = Number(nine[index]) * (index % 2 === 0 ? 2 : 1)
    sum += doubled > 9 ? doubled - 9 : doubled
  }
  return `${nine}${(10 - (sum % 10)) % 10}`
}
const ten = (yymmdd: string, serial = '123') => withCheckDigit(`${yymmdd}${serial}`)

/** The implementation before plan 13 row 19v, verbatim apart from names. */
function previousCanonical(value: string, today: Date): string | null {
  const raw = value?.trim() ?? ''
  if (!raw) return null // every input below has a valid check digit
  const digits = raw.replace(/\D/g, '')
  const month = Number(digits.slice(-8, -6))
  const day = Number(digits.slice(-6, -4))
  const realCivilDate = (year: number) => {
    const civilDay = day > 60 ? day - 60 : day
    const date = new Date(Date.UTC(year, month - 1, civilDay))
    return date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== civilDay ? null : date
  }
  if (digits.length === 12) return realCivilDate(Number(digits.slice(0, 4))) ? digits : null
  const yy = Number(digits.slice(0, 2))
  const currentYear = today.getUTCFullYear()
  let year = currentYear - (currentYear % 100) + yy
  const todayUtc = Date.UTC(currentYear, today.getUTCMonth(), today.getUTCDate())
  const birth = realCivilDate(year)
  if (!birth || birth.getTime() > todayUtc) year -= 100
  if (raw.includes('+')) year -= 100
  if (!realCivilDate(year)) return null
  return `${year}${digits.slice(2)}`
}

const midnight = (day: string) => {
  const [year, month, dayOfMonth] = day.split('-').map(Number)
  return stockholmLocalToUtc({ year, month, day: dayOfMonth })
}
const shift = (instant: Date, seconds: number) => new Date(instant.getTime() + seconds * 1000)
const yymmdd = (day: string) => day.slice(2).replaceAll('-', '')

// Stockholm days around both 2026 summer-time changes, in winter and at new year.
const days = ['2026-03-29', '2026-03-30', '2026-10-25', '2026-10-26', '2026-12-18', '2027-01-01']

describe('a person born on the Stockholm day, just after Stockholm midnight', () => {
  it.each(days)('%s: gets this century from Stockholm midnight', (day) => {
    const number = ten(yymmdd(day))
    const expected = `${day.slice(0, 4)}${number.slice(2)}`
    for (const instant of [midnight(day), shift(midnight(day), 30 * 60), shift(midnight(day), 86_399 - 3600)]) {
      expect(canonicalSwedishPersonalNumber(`${number.slice(0, 6)}-${number.slice(6)}`, instant)).toBe(expected)
      expect(canonicalSwedishPersonalNumber(number, instant)).toBe(expected)
      expect(reexported(number, instant)).toBe(expected)
    }
    // The second before Stockholm midnight the birth date is still tomorrow.
    expect(canonicalSwedishPersonalNumber(number, shift(midnight(day), -1))).toBe(`${Number(day.slice(0, 4)) - 100}${number.slice(2)}`)
    // Before the fix the window after Stockholm midnight gave the previous century.
    expect(previousCanonical(number, shift(midnight(day), 30 * 60))).toBe(`${Number(day.slice(0, 4)) - 100}${number.slice(2)}`)
  })
})

describe('no other input changes its result', () => {
  // Every birth date of the years around now and around the century boundary,
  // as personnummer and samordningsnummer, with '-', '+', no separator and 12 digits.
  const inputs: string[] = []
  for (const year of [1926, 1927, 1999, 2000, 2025, 2026, 2027]) {
    for (let time = Date.UTC(year, 0, 1); time < Date.UTC(year + 1, 0, 1); time += 86_400_000) {
      const iso = new Date(time).toISOString().slice(0, 10)
      const short = yymmdd(iso)
      const coordination = `${short.slice(0, 4)}${String(Number(short.slice(4)) + 60)}`
      for (const tenDigits of [ten(short), ten(coordination, '456')]) {
        inputs.push(tenDigits, `${tenDigits.slice(0, 6)}-${tenDigits.slice(6)}`, `${tenDigits.slice(0, 6)}+${tenDigits.slice(6)}`,
          `${iso.slice(0, 2)}${tenDigits}`)
      }
    }
  }
  const instants = days.flatMap(day => [shift(midnight(day), -1), midnight(day), shift(midnight(day), 30 * 60),
    shift(midnight(day), 90 * 60), shift(midnight(day), 12 * 3600)])

  it('differs from the previous implementation only for a birth on the Stockholm day while UTC is still the day before', () => {
    const changed: string[] = []
    let compared = 0
    for (const instant of instants) {
      const stockholmDay = currentStockholmCalendarDate(instant)
      const utcDay = instant.toISOString().slice(0, 10)
      for (const input of new Set(inputs)) {
        compared += 1
        const now = canonicalSwedishPersonalNumber(input, instant)
        const before = previousCanonical(input, instant)
        if (now === before) continue
        // Plan 4.4: this function now is normalizeSwedishIdentityNumber plus the check digit, as the SQL key. A birth
        // date after today is refused, and '+' means the year the person turns 100, also before the birthday.
        if (input.length === 12) {
          expect(now).toBeNull()
          expect(input.slice(0, 8) > stockholmDay.replaceAll('-', '')).toBe(true)
          continue
        }
        if (input.includes('+')) {
          expect(now).toBe(normalizeSwedishIdentityNumber(input, 'person', instant)?.value ?? null)
          if (now) expect(Number(stockholmDay.slice(0, 4)) - Number(now.slice(0, 4))).toBeGreaterThanOrEqual(100)
          if (now) expect(Number(stockholmDay.slice(0, 4)) - Number(now.slice(0, 4))).toBeLessThan(200)
          continue
        }
        changed.push(`${input}@${instant.toISOString()}`)
        expect(stockholmDay).not.toBe(utcDay)
        expect(input.replace(/\D/g, '').length).toBe(10)
        const civilBirth = `${now!.slice(0, 4)}-${now!.slice(4, 6)}-${String(Number(now!.slice(6, 8)) % 60).padStart(2, '0')}`
        expect(civilBirth).toBe(stockholmDay)
        expect(before).toBe(`${Number(now!.slice(0, 4)) - 100}${now!.slice(4)}`)
      }
    }
    expect(compared).toBeGreaterThan(100_000)
    // The two 10-digit forms (none, '-') of the personnummer and the samordningsnummer, at
    // Stockholm midnight and 00:30 on each day, and at 01:30 on the two days
    // that are in summer time (UTC+2) at that hour: 2026-03-30 and 2026-10-25.
    expect(changed.length).toBe(4 * (days.length * 2 + 2))
  })
})

describe('the century agrees with the SQL legal identity key', () => {
  const schema = fs.readFileSync('supabase/schema.sql', 'utf8')
  const fn = (name: string) => schema.match(new RegExp(`CREATE FUNCTION public\\.${name}\\([\\s\\S]*?\\n\\$\\$;\\n`))![0]
  let db: PGlite
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(fn('gridex_normalize_swedish_identity'))
    await db.exec(fn('gridex_swedish_legal_identity_v1'))
    await db.exec("set timezone = 'UTC'")
  }, 60_000)
  afterAll(async () => { await db?.close() })

  async function sqlKey(personal: string, instant: Date): Promise<string | null> {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(instant.getTime())
    try {
      // As 20261224451000 and the customers trigger: the Stockholm date of the statement.
      const { rows } = await db.query<{ key: string | null }>(`select public.gridex_swedish_legal_identity_v1(null, $1,
        (statement_timestamp() at time zone 'Europe/Stockholm')::date) as key`, [personal])
      return rows[0].key
    } finally {
      spy.mockRestore()
    }
  }

  it.each(days)('%s: canonical value, TypeScript twin and SQL key are equal around Stockholm midnight', async (day) => {
    const tomorrow = new Date(midnight(day).getTime() + 26 * 3600_000).toISOString().slice(0, 10)
    for (const number of [ten(yymmdd(day)), ten(yymmdd(tomorrow), '987'), ten('800101', '234')]) {
      for (const instant of [shift(midnight(day), -1), midnight(day), shift(midnight(day), 30 * 60), shift(midnight(day), 90 * 60)]) {
        const canonical = canonicalSwedishPersonalNumber(`${number.slice(0, 6)}-${number.slice(6)}`, instant)
        expect(canonical).toBe(normalizeSwedishIdentityNumber(number, 'person', instant)?.value)
        expect(canonical).toBe(await sqlKey(`${number.slice(0, 6)}-${number.slice(6)}`, instant))
      }
    }
  })
})
