import { expect, it } from 'vitest'
import { lastCompletedMeteringDay, meteringDay, reviewMetering, type MeteringEvent, type MeteringScope } from '@/lib/ediel/operations/meteringDeadlines'

const scope: MeteringScope = { company: 'A', principal: 'D', counterpart: 'N', object: 'P', series: 'S', environment: 'test', role: 'DDQ' }
function assess(event: MeteringEvent, evidenceScope = scope) {
  const outcome = reviewMetering(scope, { scope: evidenceScope, source: 'verified', applicable: true, event })
  expect(outcome).toMatchObject({ canSend: false, grantAccess: false, externalCode: null })
  return outcome
}
const base = { rule: 'M02', day: '2027-03-27', kind: 'daily_withdrawal_quarter' } as const
it.each(Object.keys(scope))('binds %s', key => {
  expect(assess(base, { ...scope, [key]: 'other' }).status).toBe('investigate')
})
it('M01–02 use civil 09:00 independently of fixed normal-time measurement', () => {
  expect(lastCompletedMeteringDay(new Date('2027-06-30T22:59:59Z'))).toBe('2027-06-29')
  expect(lastCompletedMeteringDay(new Date('2027-06-30T23:00:00Z'))).toBe('2027-06-30')
  for (const day of ['2027-03-28', '2027-10-31']) {
    const { start, end } = meteringDay(day)
    expect(Date.parse(end) - Date.parse(start)).toBe(86400000)
    expect(start.endsWith('T23:00:00.000Z')).toBe(true)
  }
  expect(assess(base)).toMatchObject({ at: '2027-03-28T07:00:00.000Z', status: 'watch' })
  expect(assess({ rule: 'M01', kind: 'production', day: '2027-10-30' }).at).toBe('2027-10-31T08:00:00.000Z')
  expect(assess({ ...base, kind: 'production' }).status).toBe('investigate')
  expect(assess({ ...base, day: '2025-05-31' }).status).toBe('investigate')
  expect(assess({ ...base, day: '2025-06-01' }).status).toBe('watch')
})
it('M03–04 separate fifth weekday and actual availability with no calendar fallback', () => {
  const monthly = { rule: 'M03', day: '2026-12-31', kind: 'monthly_withdrawal', calendar: 'K05', reading: 'actual' } as const
  expect(assess(monthly).date).toBe('2027-01-11')
  expect(assess({ ...monthly, reading: 'missing' })).toMatchObject({ date: '2027-01-11', status: 'investigate' })
  expect(assess({ ...monthly, calendar: null }).status).toBe('investigate')
  expect(assess({ ...monthly, day: '2030-12-31' }).status).toBe('investigate')
  expect(assess({ rule: 'M04', day: '2026-12-01', availableOn: '2026-12-30', calendar: 'K05' }).date).toBe('2027-01-04')
})
it.each([[true, 63, 'M06', '2027-02-01'], [false, 63, 'M05', '2027-01-13'], [true, 64, 'M05', '2027-01-13']] as const)(
  'M05/06 use both facts, visit %s fuse %s', (visit, fuse, rule, date) => {
    expect(assess({ rule: 'M05', day: '2027-01-01', visit, fuse, dailyQuarter: true })).toMatchObject({ rule, date })
  })
it.each([
  ['2027-01-04', false, null, 'M05', '2027-01-16', '2027-01-18'],
  ['2027-01-01', true, 63, 'M06', '2027-01-31', '2027-02-01'],
  ['2026-12-12', true, 64, 'M05', '2026-12-24', '2026-12-28'],
  ['2026-11-24', true, 35, 'M06', '2026-12-24', '2026-12-28'],
  ['2027-01-01', false, null, 'M05', '2027-01-13', '2027-01-13'],
] as const)('M05/06 keep nominal and effective deadlines for %s visit %s fuse %s', (day, visit, fuse, rule, nominalDate, date) => {
  expect(assess({ rule, day, visit, fuse, dailyQuarter: true })).toMatchObject({ rule, nominalDate, date, status: 'watch' })
})
it('M05/06 hold when the calendar does not cover the next business day', () => {
  expect(assess({ rule: 'M06', day: '2030-12-01', visit: true, fuse: 63, dailyQuarter: true }))
    .toMatchObject({ rule: 'M06', nominalDate: '2030-12-31', date: null, status: 'investigate' })
})
it('M05–08 preserve uncertainty, next occasion and advice', () => {
  expect(assess({ rule: 'M05', day: '2027-01-01', visit: true, fuse: null, dailyQuarter: true }).status).toBe('investigate')
  expect(assess({ rule: 'M07', day: '2027-02-28', nextAt: '2027-03-05T08:00:00Z', monthly: true }).at).toBe('2027-03-05T08:00:00Z')
  expect(assess({ rule: 'M07', day: '2027-02-28', nextAt: null, monthly: true }).status).toBe('investigate')
  expect(assess({ rule: 'M08', day: '2027-02-01', detectedOn: '2027-02-26' })).toMatchObject({ date: '2027-03-12', status: 'advisory' })
})
it('M09–10 use different anchors for forecasts', () => {
  expect(assess({ rule: 'M09', day: '2027-01-04', monthlyWithdrawal: true }).date).toBe('2027-01-01')
  expect(assess({ rule: 'M10', day: '2026-12-30', monthlyWithdrawal: true, calendar: 'K05' }).date).toBe('2027-01-08')
})
it('M11–13 preserve delivery month, leap day and actual next preliminary calculation', () => {
  expect(assess({ rule: 'M11', month: '2027-01', category: 'consumption' }).date).toBe('2026-12-24')
  expect(assess({ rule: 'M12', month: '2027-12', category: 'loss' }).date).toBe('2028-02-29')
  const event = { rule: 'M13', month: '2027-12', target: '2028-12', correctedAt: '2028-11-02T08:00:00Z',
    preliminaryAt: '2028-11-02T08:00:00.000001Z' } as const
  expect(assess(event)).toMatchObject({ status: 'immediate', before: event.preliminaryAt })
  expect(assess({ ...event, preliminaryAt: event.correctedAt }).status).toBe('investigate')
  expect(assess({ ...event, preliminaryAt: '2030-01-01T00:00:00Z' }).status).toBe('investigate')
  const january = { ...event, month: '2026-01', target: '2027-01',
    correctedAt: '2026-12-01T10:00:00Z', preliminaryAt: '2026-12-23T09:00:00Z' }
  expect(assess(january).status).toBe('immediate')
  expect(assess({ ...january, correctedAt: '2029-02-01T00:00:00Z',
    preliminaryAt: '2030-01-01T00:00:00Z' }).status).toBe('investigate')
  expect(assess({ ...event, target: '2028-11' }).status).toBe('investigate')
})
it('M14–15 impose no invented minute deadline and never authorize a request', () => {
  expect(assess({ rule: 'M14', day: '2026-10-01', agreement: false })).toMatchObject({ status: 'investigate', date: null })
  const pair = { rule: 'M15', reportedAt: '2026-12-31T23:00:00Z', svkAt: '2027-01-01T00:00:00+01:00' } as const
  expect(assess(pair).status).toBe('coincident')
  expect(assess({ ...pair, reportedAt: '2026-12-31T23:00:00.000001Z' }).status).toBe('investigate')
  expect(assess({ ...pair, reportedAt: '2026-12-31T22:59:59Z', svkAt: '2026-12-31T22:59:59Z' }).status).toBe('investigate')
})
const shares = { ...scope, area: 'AAA', brp: 'B' }
function assessShares(event: MeteringEvent, evidenceScope: MeteringScope = shares, expected: MeteringScope = shares) {
  const result = reviewMetering(expected, { scope: evidenceScope, source: 'verified', applicable: true, event })
  expect(result).toMatchObject({ canSend: false, grantAccess: false, externalCode: null })
  return result
}
it.each(['M16', 'M17'] as const)('%s binds supplier, BRP and area to both the request and its evidence', rule => {
  const event = { rule, month: '2027-01', supplier: 'D', brp: 'B', area: 'AAA',
    basis: rule === 'M16' ? 'previous_year' as const : 'measured' as const }
  expect(assessShares(event).status).toBe('watch')
  expect(assessShares({ ...event, supplier: 'other' }).status).toBe('investigate')
  for (const key of ['brp', 'area'] as const) {
    const different = { ...shares, [key]: 'other' }
    expect(assessShares({ ...event, [key]: 'other' }).status).toBe('investigate')
    expect(assessShares(event, different).status).toBe('investigate')
    expect(assessShares(event, shares, different).status).toBe('investigate')
  }
  expect(assessShares(event, scope, scope).status).toBe('investigate')
})
it('M16–17 separate preparation month and comparison period from reporting', () => {
  const next = { rule: 'M16', month: '2027-12', basis: 'previous_year', supplier: 'D', brp: 'B', area: 'AAA' } as const
  expect(assessShares(next)).toMatchObject({ target: '2028-01', reference: '2027-01', date: null })
  expect(assessShares({ ...next, rule: 'M17', month: '2027-01', basis: 'measured' })).toMatchObject({ target: '2026-12', reference: '2026-12' })
  expect(assessShares({ ...next, rule: 'M17' }).status).toBe('investigate')
  expect(assessShares({ ...next, month: '2026-12' }).status).toBe('investigate')
})

it('M09–10 require a supplier and M14 requires both date and agreement', () => {
  const producer = { ...scope, role: 'DGI' } as const
  for (const rule of ['M09', 'M10'] as const) {
    expect(reviewMetering(producer, { source: 'verified', applicable: true, scope: producer,
      event: { rule, day: '2027-01-04', monthlyWithdrawal: true, calendar: 'K05' } }).status).toBe('investigate')
  }
  expect(assess({ rule: 'M14', day: '2026-09-30', agreement: true }).status).toBe('investigate')
  expect(assess({ rule: 'M14', day: '2026-10-01', agreement: true }).status).toBe('contract_review')
})
