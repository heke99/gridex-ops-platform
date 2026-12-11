// Rättningsplanen: G2-E73-TIDPUNKT (rättningsplanen steg 11)
// E73 för saknade värden köas tidigast fem vardagar efter leveransperioden; tidsresa
// över helger och helgdagar (lag 1930:173).
import { describe, expect, it } from 'vitest'
import { e73RequestAllowed, earliestE73Date } from '@/lib/metering/e73Timing'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

describe('Tidigaste E73 (G2-E73-TIDPUNKT)', () => {
  it('november 2026: fem vardagar efter 30 november är 7 december', () => {
    const { end } = stockholmMonthBounds('2026-11')
    expect(earliestE73Date(end)).toBe('2026-12-07')
    expect(e73RequestAllowed(end, new Date('2026-12-01T00:20:00+01:00'))).toBe(false)
    expect(e73RequestAllowed(end, new Date('2026-12-04T18:20:00+01:00'))).toBe(false)
    expect(e73RequestAllowed(end, new Date('2026-12-07T00:20:00+01:00'))).toBe(true)
  })
  it('december 2026: helgdagarna 1 och 6 januari räknas inte som vardagar', () => {
    const { end } = stockholmMonthBounds('2026-12')
    // 31 dec + vardagar 4, 5, 7, 8, 11 januari 2027.
    expect(earliestE73Date(end)).toBe('2027-01-11')
    expect(e73RequestAllowed(end, new Date('2027-01-08T12:00:00+01:00'))).toBe(false)
    expect(e73RequestAllowed(end, new Date('2027-01-11T06:20:00+01:00'))).toBe(true)
  })
})
