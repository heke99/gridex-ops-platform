// ediel-defect: G2-D-KUNDINFO-MINASIDOR
import { describe, expect, it } from 'vitest'
import { kundinfoEfterZ13 } from '@/lib/ediel/permissions/permissionStateMachine'

describe('kundinformation efter positiv APERAK på egen Z13 (G2-D-KUNDINFO-MINASIDOR)', () => {
  it('positiv APERAK ger åtgärden att informera kunden, i läget manuell', () => {
    const r = kundinfoEfterZ13('z13_sent', 'aperak_positive', '2026-12-10T10:00:00Z')
    expect(r?.atgard).toBe('informera_kund_signera_mina_sidor')
    expect(r?.regel.period.lage).toBe('manuell')
  })
  it('andra övergångar ger ingen åtgärd', () => {
    expect(kundinfoEfterZ13('z13_sent', 'aperak_negative', '2026-12-10T10:00:00Z')).toBeNull()
    expect(kundinfoEfterZ13('draft', 'aperak_positive', '2026-12-10T10:00:00Z')).toBeNull()
  })
})
