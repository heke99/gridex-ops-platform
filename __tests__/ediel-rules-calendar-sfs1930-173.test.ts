// ediel-rule: Z04L-FRIST (helgflytt enligt SFS 1930:173)
import { describe, expect, it } from 'vitest'
import {
  addBusinessDays,
  helgdag,
  isBusinessDay,
  nextBusinessDay,
  shiftToBusinessDay,
} from '@/lib/ediel/rules/calendar/sfs1930_173'
import { stockholmDateForInstant, stockholmDayEndUtc } from '@/lib/time/stockholm'

// Påskdagen räknas oberoende av tabellen (Meeus/Jones/Butcher), så testet
// kontrollerar den incheckade datan i stället för att upprepa den.
function easter(year: number): string {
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
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function plus(datum: string, days: number): string {
  const d = new Date(`${datum}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function dayOfWeek(datum: string): number {
  return new Date(`${datum}T00:00:00Z`).getUTCDay()
}

const YEARS = [2026, 2027, 2028, 2029, 2030]

describe('SFS 1930:173 helgdagar 2026–2030', () => {
  it.each(YEARS)('påsk %i: långfredag, påskdagen, annandag påsk och Kristi himmelsfärd', (year) => {
    const sunday = easter(year)
    expect(helgdag(plus(sunday, -2))).toEqual({ namn: 'långfredagen', typ: 'allmän helgdag' })
    expect(helgdag(sunday)).toEqual({ namn: 'påskdagen', typ: 'allmän helgdag' })
    expect(helgdag(plus(sunday, 1))).toEqual({ namn: 'annandag påsk', typ: 'allmän helgdag' })
    expect(helgdag(plus(sunday, 39))).toEqual({ namn: 'Kristi himmelsfärds dag', typ: 'allmän helgdag' })
    expect(helgdag(plus(sunday, 49))).toEqual({ namn: 'pingstdagen', typ: 'allmän helgdag' })
    expect(isBusinessDay(plus(sunday, -2))).toBe(false)
    expect(isBusinessDay(plus(sunday, 1))).toBe(false)
    expect(isBusinessDay(plus(sunday, -3))).toBe(true) // skärtorsdag är vardag
    expect(isBusinessDay(plus(sunday, 2))).toBe(true)
  })

  it.each(YEARS)('midsommar %i: aftonen är fredagen 19–25 juni och likställd med helgdag', (year) => {
    const afton = [19, 20, 21, 22, 23, 24, 25]
      .map((day) => `${year}-06-${day}`)
      .find((datum) => dayOfWeek(datum) === 5)!
    expect(helgdag(afton)).toEqual({ namn: 'midsommarafton', typ: 'midsommarafton' })
    expect(helgdag(plus(afton, 1))).toEqual({ namn: 'midsommardagen', typ: 'allmän helgdag' })
    expect(isBusinessDay(afton)).toBe(false)
    expect(isBusinessDay(plus(afton, -1))).toBe(true)
    expect(nextBusinessDay(plus(afton, -1))).toBe(plus(afton, 3))
  })

  it.each(YEARS)('jul och nyår %i', (year) => {
    expect(helgdag(`${year}-12-24`)).toEqual({ namn: 'julafton', typ: 'julafton' })
    expect(helgdag(`${year}-12-25`)?.namn).toBe('juldagen')
    expect(helgdag(`${year}-12-26`)?.namn).toBe('annandag jul')
    expect(helgdag(`${year}-12-31`)).toEqual({ namn: 'nyårsafton', typ: 'nyårsafton' })
    expect(helgdag(`${year}-01-01`)?.namn).toBe('nyårsdagen')
    expect(helgdag(`${year}-01-06`)?.namn).toBe('trettondedag jul')
    for (const datum of [`${year}-12-24`, `${year}-12-25`, `${year}-12-26`, `${year}-12-31`, `${year}-01-01`]) {
      expect(isBusinessDay(datum)).toBe(false)
    }
  })

  it('vanliga vardagar och helger', () => {
    expect(isBusinessDay('2026-12-28')).toBe(true) // måndag
    expect(isBusinessDay('2027-01-02')).toBe(false) // lördag
    expect(isBusinessDay('2027-01-03')).toBe(false) // söndag
    expect(helgdag('2026-12-28')).toBeNull()
  })

  it('helgflytt och vardagsräkning', () => {
    expect(nextBusinessDay('2026-12-23')).toBe('2026-12-28')
    expect(shiftToBusinessDay('2026-12-31')).toBe('2027-01-04')
    expect(shiftToBusinessDay('2027-01-01')).toBe('2027-01-04')
    expect(shiftToBusinessDay('2027-01-02')).toBe('2027-01-04')
    expect(shiftToBusinessDay('2026-12-28')).toBe('2026-12-28')
    expect(addBusinessDays('2026-04-02', 1)).toBe('2026-04-07')
    expect(addBusinessDays('2026-12-23', 3)).toBe('2026-12-30')
    expect(addBusinessDays('2026-12-29', 0)).toBe('2026-12-29')
  })

  it('fail closed utanför tabellen och för ogiltiga datum', () => {
    expect(() => isBusinessDay('2025-12-31')).toThrow('ediel_calendar_out_of_range:2025-12-31')
    expect(() => isBusinessDay('2031-01-02')).toThrow('ediel_calendar_out_of_range:2031-01-02')
    expect(() => shiftToBusinessDay('2030-12-31')).toThrow('ediel_calendar_out_of_range:2031-01-01')
    expect(() => isBusinessDay('2026-02-30')).toThrow('ediel_rule_invalid_date:2026-02-30')
    expect(() => addBusinessDays('2026-12-29', -1)).toThrow('ediel_calendar_invalid_days')
  })
})

describe('Stockholmstid', () => {
  it('väljer datum i Stockholm, inte UTC', () => {
    expect(stockholmDateForInstant('2026-12-30T22:59:59.999Z')).toBe('2026-12-30')
    expect(stockholmDateForInstant('2026-12-30T23:00:00.000Z')).toBe('2026-12-31')
    expect(stockholmDateForInstant('2027-06-30T22:00:00.000Z')).toBe('2027-07-01') // sommartid
  })

  it('räknar dygnsgränser över sommartid och vintertid', () => {
    expect(stockholmDayEndUtc('2027-06-30').toISOString()).toBe('2027-06-30T21:59:59.999Z')
    expect(stockholmDayEndUtc('2027-10-31').toISOString()).toBe('2027-10-31T22:59:59.999Z') // omställning till vintertid
    expect(stockholmDayEndUtc('2027-01-04').toISOString()).toBe('2027-01-04T22:59:59.999Z')
    expect(stockholmDayEndUtc('2027-03-27').toISOString()).toBe('2027-03-27T22:59:59.999Z') // före omställning
    expect(stockholmDayEndUtc('2027-03-28').toISOString()).toBe('2027-03-28T21:59:59.999Z') // omställningsdygnet
  })
})
