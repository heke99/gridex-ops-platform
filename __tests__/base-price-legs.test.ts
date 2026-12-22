// Equal legs of one price are both real while they add up to 100 %; only legs beyond that are old copies per price area.
import { expect, it, vi } from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
import { filterBaseComponentsForUnderlay } from '@/lib/pricing/priceSourceResolver'

type Components = Parameters<typeof filterBaseComponentsForUnderlay>[0]
const spot = (weightPercent: number, extra: object = {}) => ({ sourceType: 'spot', weightPercent, ...extra })
const weights = (components: object[]) => filterBaseComponentsForUnderlay(components as Components, { priceArea: 'SE3', periodStart: '2027-03-01', periodEnd: '2027-04-01' } as never).map((leg) => leg.weightPercent)
it('keeps two real halves and drops copies', () => {
  expect(weights([spot(50), spot(50)])).toEqual([50, 50])
  expect(weights([spot(50, { priceArea: 'SE3' }), spot(50, { priceArea: 'SE3' })])).toEqual([50, 50])
  expect(weights([spot(100), spot(100), spot(100), spot(100)])).toEqual([100])
  expect(weights([spot(40), spot(40), { sourceType: 'fixed', weightPercent: 60, fixedPriceSekPerKwh: 1 }])).toEqual([40, 60])
  const windows = [{ validFrom: '2027-03-01', validTo: '2027-03-14' }, { validFrom: '2027-03-15' }]
  expect(weights(windows.flatMap((window) => [spot(50, window), spot(50, window)]))).toEqual([50, 50, 50, 50])
})
