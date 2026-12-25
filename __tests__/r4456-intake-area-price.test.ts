import { expect, it } from 'vitest'
import { intakeAreaPrices } from '@/lib/customers/intakeAreaPrices'

const fixed = (price_area: string, amount: number) => ({ source_type: 'fixed', price_area, fixed_price_sek_per_kwh: amount })
const prices = (...rows: ReturnType<typeof fixed>[]) => intakeAreaPrices({ contract_type:'fixed', commercial_snapshot:{base_components:rows} })

it('keeps exact öre values for the selected area and does not infer a third area', () => {
  expect(prices(fixed('SE4',1.15), fixed('SE1',1.235))).toEqual({SE4:115, SE1:123.5})
})

it('isolates duplicate area prices and keeps other explicit values', () => {
  expect(prices(fixed('SE3',1),fixed('SE4',2),fixed('SE3',3))).toEqual({SE3:null,SE4:200})
  expect(prices(fixed('SE1',1),fixed('',2))).toEqual({})
})

it('leaves genuinely flat and non-fixed offers to their own pricing paths', () => {
  expect(prices(fixed('',1))).toBeNull()
  expect(intakeAreaPrices({contract_type:'variable_hourly',commercial_snapshot:{base_components:[fixed('SE1',2)]}})).toBeNull()
})
