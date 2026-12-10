// Rättningsplanen: F-E74, F-S07 (rättningsplanen steg 11)
import { describe, expect, it } from 'vitest'
import { getRule } from '@/lib/ediel/rules/registry'

describe('E74 och S07 är manuella regler (F-E74, F-S07)', () => {
  for (const id of ['MSG-U-E74', 'MSG-U-S07']) {
    it(`${id} har läget manuell och kräver bilateral överenskommelse`, () => {
      const regel = getRule(id)
      expect(regel.perioder.every((p) => p.lage === 'manuell')).toBe(true)
      expect(regel.kraverBilateral).toBe(true)
    })
  }
})
