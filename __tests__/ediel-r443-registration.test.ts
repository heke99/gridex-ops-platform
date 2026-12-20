import { describe, expect, it } from 'vitest'
import { reviewRegistration, type RegistrationCase } from '@/lib/ediel/operations/registrationReview'
import type { ReviewScope } from '@/lib/ediel/operations/statutoryReview'

const scope: ReviewScope = { companyId: 'company', environment: 'test', caseId: 'case', objectId: 'object', legalPartyId: 'party' }
const day = (date: string) => ({ ...scope, date, reference: 'evidence-' + date })
const info = { ...day('2028-02-16'), role: 'RE', recipient: 'eSett', complete: true } as const
const review = (input: RegistrationCase) => reviewRegistration(scope, input)
const relation = { reId: 're', mga: 'mga' }
const registered = { ...day('2027-03-26'), ...relation, role: 'BRP', recipient: 'eSett' } as const
const re = { ...day('2027-03-20'), reId: 're', source: 'eSett', validFrom: '2027-04-01', complete: true } as const
const n2 = { rule: 'N02', ...relation, re, registered } as const
const n3 = {
  rule: 'N03', ...relation, re: { ...re, validFrom: '2027-03-20' },
  planned: { ...day('2027-03-31'), ...relation, role: 'BRP' },
  checked: { ...day('2027-03-26'), ...relation, source: 'eSett', state: 'absent' },
} as const

describe('NBS §3.5.9 tabell 6', () => {
  it('N01 counts 14 days over leap day without establishing validity', () => {
    expect(review({ rule: 'N01', info })).toMatchObject({ status: 'watch', date: '2028-03-01' })
  })
  it.each([{ complete: false }, { date: '2027-02-29' }, { recipient: 'DDQ' }, { role: 'BRP' }, { reference: '' },
    { date: '2027-02-28T23:00Z' }, { date: '9999-12-31' }])('N01 holds uncertain receipt %j', change => {
    expect(review({ rule: 'N01', info: { ...info, ...change } })).toMatchObject({ status: 'held', date: null })
  })
  it.each(['companyId', 'environment', 'caseId', 'legalPartyId', 'objectId'])('N01 N02 N03 reject foreign %s', key => {
    expect(review({ rule: 'N01', info: { ...info, [key]: 'other' } }).status).toBe('held')
    expect(review({ ...n2, registered: { ...registered, [key]: 'other' } }).status).toBe('held')
    expect(review({ ...n3, checked: { ...n3.checked, [key]: 'other' } }).status).toBe('held')
  })
  it.each(['2027-04-01', '2027-03-31', '2027-03-29'])('N02 takes later of RE validity %s and BRP +5 across DST', validFrom => {
    expect(review({ ...n2, re: { ...re, validFrom } })).toMatchObject({
      status: 'watch', date: validFrom === '2027-04-01' ? validFrom : '2027-03-31',
    })
  })
  it('N02 allows registration on RE registration day and holds an earlier one', () => {
    expect(review({ ...n2, registered: { ...registered, date: re.date } }).date).toBe(re.validFrom)
    expect(review({ ...n2, registered: { ...registered, date: '2027-03-19' } }).status).toBe('held')
  })
  it.each([{ mga: 'other' }, { reId: 'other' }, { recipient: 'DDQ' }, { role: 'RE' }])('N02 checks BRP relationship %j', change => {
    expect(review({ ...n2, registered: { ...registered, ...change } }).status).toBe('held')
  })
  it.each([{ complete: false }, { source: 'DDQ' }, { validFrom: '2027-03-19' }, { reId: 'other' }])('N02 checks RE record %j', change => {
    expect(review({ ...n2, re: { ...re, ...change } }).status).toBe('held')
  })
  it('N03 monitors through D-5 and reports absence immediately after, without adding 14 days', () => {
    expect(review(n3)).toMatchObject({ status: 'watch', date: '2027-03-26' })
    expect(review({ ...n3, checked: { ...n3.checked, date: '2027-03-27' } })).toMatchObject({ status: 'late', date: '2027-03-26' })
  })
  it('N03 requires already valid RE and consistent MGA, time and registration state', () => {
    expect(review({ ...n3, re }).status).toBe('held')
    expect(review({ ...n3, planned: { ...n3.planned, mga: 'other' } }).status).toBe('held')
    expect(review({ ...n3, registered }).status).toBe('held')
    expect(review({ ...n3, checked: { ...n3.checked, state: 'registered' } }).status).toBe('held')
  })
  it.each([['2027-03-26', 'observed'], ['2027-03-27', 'late'], ['2027-03-29', 'held']])('N03 verifies actual registration %s', (date, status) => {
    expect(review({ ...n3, checked: { ...n3.checked, date: '2027-03-28', state: 'registered' }, registered: { ...registered, date } }).status).toBe(status)
  })
})

const report = {
  rule: 'EU01', authority: { ...day('2027-07-02'), role: 'Ei', country: 'SE', subject: 'national-report' },
  entso: { ...day('2027-07-01'), recipient: 'ENTSO-E' }, dso: { ...day('2027-07-01'), recipient: 'EU DSO' },
  commission: { ...day('2027-06-30'), recipient: 'Commission' },
} as const
describe('EU01 EU24 art. 9.4 and F 10:40', () => {
  it.each(['DDQ', 'DGI'])('EU01 excludes %s without switch or timer', role => {
    expect(review({ rule: 'EU01', authority: { ...report.authority, role } })).toMatchObject({ status: 'outside', date: null })
  })
  it('EU01 applies FJAN only for the Swedish national report', () => {
    for (const change of [{ date: '2026-12-31' }, { country: 'NO' }, { subject: 'switch' }]) {
      expect(review({ ...report, authority: { ...report.authority, ...change } }).status).toBe('outside')
    }
    expect(review({ rule: 'EU01', authority: { ...report.authority, date: '2027-01-01' } })).toMatchObject({ status: 'held' })
  })
  it('EU01 includes July 1 and distinguishes later reporting from missing evidence', () => {
    expect(review(report)).toMatchObject({ status: 'observed', date: '2027-07-01' })
    expect(review({ ...report, dso: { ...report.dso, date: '2027-07-02' } }).status).toBe('late')
    expect(review({ ...report, commission: undefined }).status).toBe('held')
  })
  it.each([{ recipient: 'EU DSO' }, { companyId: 'other' }, { date: '2027-07-03' }, { reference: '' }])('EU01 rejects %j', change => {
    expect(review({ ...report, entso: { ...report.entso, ...change } }).status).toBe('held')
  })
})

it('N03 requires RE already valid when registered, earlier registrations need N02', () => {
  const checked = { ...n3.checked, state: 'registered' } as const
  const verify = (date: string) => review({ ...n3, checked, re: { ...re, validFrom: '2027-03-25' }, registered: { ...registered, date } })
  expect(verify('2027-03-24').status).toBe('held')
  expect(verify('2027-03-25').status).toBe('observed')
})
