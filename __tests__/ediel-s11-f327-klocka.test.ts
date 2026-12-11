// Rättningsplanen: G2-F327-KLOCKA (rättningsplanen steg 11)
import { describe, expect, it } from 'vitest'
import { permissionEndDayBoundary } from '@/lib/ediel/prodat/dayBoundary327'
import { renderProdatDateField } from '@/lib/ediel/prodat/prodatDateFields'

const dtm327 = (value: string) => renderProdatDateField('327', permissionEndDayBoundary(value))

describe('Fält 327 vid dygnsgräns (G2-F327-KLOCKA)', () => {
  it('skriver dygnsgränsen under sommartid som 0000 samma dag', () => {
    expect(dtm327('2026-06-18T00:00:00+02:00')).toMatch(/:202606180000:203$/)
  })
  it('skriver dygnsgränsen under normaltid som 0000 samma dag', () => {
    expect(dtm327('2026-01-18T00:00:00+01:00')).toMatch(/:202601180000:203$/)
  })
  it('räknar fortfarande om en tidpunkt som inte är dygnsgräns', () => {
    expect(dtm327('2026-06-18T12:00:00+02:00')).toMatch(/:202606181100:203$/)
  })
})
