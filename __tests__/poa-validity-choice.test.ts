// Owner decision 2026-12-19: staff choose when a fullmakt starts (signing day
// or a date not in the past) and how long it runs (1–36 months, default 12, or
// a last day). Calls the pure model that the staff forms, the signing pages and
// the server actions use; the database repeats the rules (see
// poa-validity-choice-sql.test.ts, which runs the same cases in PostgreSQL).
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_POA_VALIDITY,
  PoaValidityElapsedError,
  PoaValidityInputError,
  addCalendarMonths,
  normalizePoaValidityChoice,
  poaValidityCustomerText,
  poaValidityInputFromForm,
  poaValidityStaffLabel,
  resolvePoaValidity,
  storedPoaValidityChoice,
} from '@/lib/customers/poaValidity'

const TODAY = '2027-01-10'
const refused = (input: Parameters<typeof normalizePoaValidityChoice>[0]) => {
  try {
    normalizePoaValidityChoice(input, TODAY)
  } catch (error) {
    expect(error).toBeInstanceOf(PoaValidityInputError)
    return (error as Error).message
  }
  throw new Error('expected a refusal')
}

describe('staff choice of fullmakt validity', () => {
  it('defaults to the signing day and 12 months', () => {
    expect(normalizePoaValidityChoice(null, TODAY)).toEqual(DEFAULT_POA_VALIDITY)
    expect(normalizePoaValidityChoice({ starts: '', ends: '', months: '' }, TODAY)).toEqual(DEFAULT_POA_VALIDITY)
    expect(DEFAULT_POA_VALIDITY).toEqual({ schema: 'gridex_poa_validity_choice_v1', starts: 'on_signing', start_date: null,
      ends: 'months', months: 12, end_date: null })
  })

  it('accepts a start date from today and a number of months, ignoring the unused fields', () => {
    expect(normalizePoaValidityChoice({ starts: 'fixed_date', start_date: '2027-01-15', ends: 'months', months: '24', end_date: '2030-01-01' }, TODAY))
      .toEqual({ schema: 'gridex_poa_validity_choice_v1', starts: 'fixed_date', start_date: '2027-01-15', ends: 'months', months: 24, end_date: null })
    expect(normalizePoaValidityChoice({ starts: 'on_signing', start_date: '2020-01-01', ends: 'end_date', months: 'x', end_date: '2027-06-30' }, TODAY))
      .toEqual({ schema: 'gridex_poa_validity_choice_v1', starts: 'on_signing', start_date: null, ends: 'end_date', months: null, end_date: '2027-06-30' })
    expect(normalizePoaValidityChoice({ starts: 'fixed_date', start_date: TODAY }, TODAY).start_date).toBe(TODAY)
  })

  it('refuses a past start, a bad date, months outside 1–36, an end not after the start and more than 36 months', () => {
    expect(refused({ starts: 'fixed_date', start_date: '2027-01-09' })).toBe('Startdatumet kan inte ligga bakåt i tiden.')
    expect(refused({ starts: 'fixed_date', start_date: '2027-02-30' })).toBe('Ange startdatum som ÅÅÅÅ-MM-DD.')
    expect(refused({ starts: 'fixed_date' })).toBe('Ange startdatum som ÅÅÅÅ-MM-DD.')
    for (const months of [0, 37, 1.5, 'tolv']) expect(refused({ months })).toBe('Ange antal månader mellan 1 och 36.')
    expect(refused({ ends: 'end_date', end_date: TODAY })).toBe('Slutdatumet måste ligga efter startdagen.')
    expect(refused({ starts: 'fixed_date', start_date: '2027-03-01', ends: 'end_date', end_date: '2027-03-01' }))
      .toBe('Slutdatumet måste ligga efter startdagen.')
    // 36 months from 2027-01-10 ends on 2030-01-09.
    expect(normalizePoaValidityChoice({ ends: 'end_date', end_date: '2030-01-09' }, TODAY).end_date).toBe('2030-01-09')
    expect(refused({ ends: 'end_date', end_date: '2030-01-10' })).toBe('Fullmakten kan gälla högst 36 månader.')
    expect(refused({ starts: 'later' })).toBe('Välj när fullmakten börjar gälla och hur länge den gäller.')
  })

  it('reads the staff form fields', () => {
    const form = new FormData()
    form.set('poa_validity_starts', 'fixed_date')
    form.set('poa_validity_start_date', '2027-02-01')
    form.set('poa_validity_ends', 'months')
    form.set('poa_validity_months', '6')
    expect(normalizePoaValidityChoice(poaValidityInputFromForm(form), TODAY)).toMatchObject({ start_date: '2027-02-01', months: 6 })
  })
})

describe('validity stored at signing', () => {
  it('counts months from the signing day: last day is the day before the same date', () => {
    expect(resolvePoaValidity(null, '2027-01-15')).toEqual({ validFrom: '2027-01-15', validTo: '2028-01-14' })
    expect(resolvePoaValidity({ ...DEFAULT_POA_VALIDITY, months: 6 }, '2027-08-31')).toEqual({ validFrom: '2027-08-31', validTo: '2028-02-28' })
    expect(addCalendarMonths('2028-02-29', 12)).toBe('2029-02-28')
  })

  it('uses a chosen start and its frozen end, but never starts before the signing day', () => {
    const choice = normalizePoaValidityChoice({ starts: 'fixed_date', start_date: '2027-01-15' }, TODAY)
    expect(resolvePoaValidity(choice, '2027-01-11')).toEqual({ validFrom: '2027-01-15', validTo: '2028-01-14' })
    expect(resolvePoaValidity(choice, '2027-01-17')).toEqual({ validFrom: '2027-01-17', validTo: '2028-01-14' })
  })

  it('keeps a chosen last day and refuses a signing after it', () => {
    const choice = normalizePoaValidityChoice({ ends: 'end_date', end_date: '2027-01-12' }, TODAY)
    expect(resolvePoaValidity(choice, '2027-01-12')).toEqual({ validFrom: '2027-01-12', validTo: '2027-01-12' })
    expect(() => resolvePoaValidity(choice, '2027-01-13')).toThrow(PoaValidityElapsedError)
  })
})

describe('text the customer reads', () => {
  it('states the start and end in plain Swedish', () => {
    expect(poaValidityCustomerText(null)).toBe('Fullmakten gäller i 12 månader från godkännandet, till och med dagen före samma datum.')
    expect(poaValidityCustomerText({ ...DEFAULT_POA_VALIDITY, months: 1 })).toBe('Fullmakten gäller i 1 månad från godkännandet, till och med dagen före samma datum.')
    expect(poaValidityCustomerText(normalizePoaValidityChoice({ ends: 'end_date', end_date: '2027-06-30' }, TODAY)))
      .toBe('Fullmakten gäller från den dag du signerar till och med 2027-06-30.')
    expect(poaValidityCustomerText(normalizePoaValidityChoice({ starts: 'fixed_date', start_date: '2027-01-15' }, TODAY)))
      .toBe('Fullmakten gäller från och med 2027-01-15 till och med 2028-01-14. Signerar du senare än startdagen gäller den från den dag du signerar.')
    expect(poaValidityStaffLabel(normalizePoaValidityChoice({ starts: 'fixed_date', start_date: '2027-01-15', months: 24 }, TODAY)))
      .toBe('från 2027-01-15, 24 månader')
  })

  it('reads stored choices, including links frozen before the choice existed', () => {
    expect(storedPoaValidityChoice({ months: 12, starts: 'on_acceptance' })).toEqual(DEFAULT_POA_VALIDITY)
    const stored = normalizePoaValidityChoice({ starts: 'fixed_date', start_date: '2027-01-15', ends: 'end_date', end_date: '2027-12-31' }, TODAY)
    expect(storedPoaValidityChoice(JSON.parse(JSON.stringify(stored)))).toEqual(stored)
    expect(storedPoaValidityChoice({ ...stored, start_date: null })).toBeNull()
    expect(storedPoaValidityChoice({ ...stored, months: 12 })).toBeNull()
    expect(storedPoaValidityChoice('12 månader')).toBeNull()
    expect(storedPoaValidityChoice(null)).toBeNull()
  })
})
