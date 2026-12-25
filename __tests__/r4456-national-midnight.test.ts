// r4456: 13.7, SV.07. Provplanen för hävning får inte hamna på två olika dagar vid svensk midnatt.
import { expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { nationalRescissionFixturePlan, nationalRescissionMidnightWait } from '../scripts/helpers/nationalRescissionNative'

it.each([
  // Vintertid: marknadsdygnet och det svenska dygnet byter samtidigt.
  ['2026-12-24T22:58:00.000Z', 240_000], ['2026-12-24T22:57:59.999Z', 0], ['2026-12-24T22:59:59.999Z', 120_001],
  ['2026-12-24T23:00:00.000Z', 120_000], ['2026-12-24T23:00:59.000Z', 61_000], ['2026-12-24T23:01:59.999Z', 1], ['2026-12-24T23:02:00.000Z', 0],
  ['2026-12-24T12:00:00.000Z', 0],
  // Sommartid: det svenska dygnet byter en timme före marknadsdygnet.
  ['2027-07-01T21:59:00.000Z', 180_000], ['2027-07-01T22:30:00.000Z', 0], ['2027-07-01T23:00:30.000Z', 90_000],
])('klockan %s ger väntan %i ms', (clock, wait) => { expect(nationalRescissionMidnightWait(clock)).toBe(wait) })

it('efter väntan ligger hävningen på en dag och leveransen slutar vid nästa midnatt', () => {
  for (let second = -180; second <= 180; second += 1) {
    const clock = new Date(Date.parse('2026-12-24T23:00:00Z') + second * 1000)
    const start = new Date(clock.getTime() + nationalRescissionMidnightWait(clock.toISOString()))
    const plan = nationalRescissionFixturePlan(start.toISOString())
    const day = (at: string) => new Date(Date.parse(at) + 3_600_000).toISOString().slice(0, 10)
    const rescinded = day(start.toISOString())
    expect(new Set([plan.observedAt, plan.issuedAt, plan.completedAt].map(day))).toEqual(new Set([rescinded]))
    expect(plan.endDate).toBe(new Date(Date.parse(rescinded) + 86_400_000).toISOString().slice(0, 10))
    expect(plan.effectiveAt).toBe(rescinded + 'T23:00:00.000Z')
    expect(plan.endWireMinute).toBe(plan.endDate.replaceAll('-', '') + '0000')
  }
  expect(() => nationalRescissionMidnightWait('ingen tid')).toThrow('national_native_database_clock_required')
})
