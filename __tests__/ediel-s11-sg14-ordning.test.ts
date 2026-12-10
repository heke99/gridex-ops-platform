// Rättningsplanen: G2-E1-SG14-ORDNING (rättningsplanen steg 11)
import { describe, expect, it } from 'vitest'
import { orderSg14Pairs } from '@/lib/ediel/prodat/builders/sg14Order'

describe('SG14 i stigande kodordning (G2-E1-SG14-ORDNING)', () => {
  it('skriver Z04 och Z12 före Z13, och CAV följer sin CCI', () => {
    expect(orderSg14Pairs(['CCI++Z13', 'CAV+S17', 'CCI++Z04', 'CAV+Z04', 'CCI++Z12', 'CAV+:PT1H', 'CCI++Z22', 'CAV+E19']))
      .toEqual(['CCI++Z04', 'CAV+Z04', 'CCI++Z12', 'CAV+:PT1H', 'CCI++Z13', 'CAV+S17', 'CCI++Z22', 'CAV+E19'])
  })
  it('behåller segment utanför CCI-par efter paren, i sin ordning', () => {
    expect(orderSg14Pairs(['CCI++Z15', 'CAV+X', 'CCI++Z14', 'CAV+:::P', 'RFF+MG:1', 'RFF+Z02:2']))
      .toEqual(['CCI++Z14', 'CAV+:::P', 'CCI++Z15', 'CAV+X', 'RFF+MG:1', 'RFF+Z02:2'])
  })
})
