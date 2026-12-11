// ediel-defect: S13-DGI-FORMAGESPARR (rättningsplanen 2026-12-07, steg 13)
// Energidelning som DGI släpps först när rollen är verifierad och ikraftträdandet passerats.
import { describe, expect, it } from 'vitest'
import { assertEdielFutureCapabilityHeld } from '@/lib/ediel/core/futureCapabilityPolicy'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'

describe('förmågespärren för energidelning som DGI', () => {
  it('släpps med verifierad DGI-roll från ikraftträdandet', () => {
    expect(() => assertEdielFutureCapabilityHeld('energy_sharing', '2027-01-01', { dgiRoleVerified: true })).not.toThrow()
  })
  it('hålls före ikraftträdandet även med verifierad roll', () => {
    expect(() => assertEdielFutureCapabilityHeld('energy_sharing', '2026-12-31', { dgiRoleVerified: true })).toThrow(/held:before_effective_date/)
  })
  it.each([undefined, null, { dgiRoleVerified: false }])('hålls utan verifierad roll: %o', (activation) => {
    expect(() => assertEdielFutureCapabilityHeld('energy_sharing', '2027-06-01', activation)).toThrow(/held:activation_evidence_missing/)
  })
  it('rör inte andra förmågor', () => {
    expect(() => assertEdielFutureCapabilityHeld(null, '2027-06-01')).not.toThrow()
  })
})

describe('förmågespärren i den kanoniska policyn', () => {
  const input = { family: 'PRODAT', messageCode: 'Z13', direction: 'outbound', referenceDate: '2027-06-01', requestedCapability: 'energy_sharing' } as const
  const held = (activation?: { dgiRoleVerified: boolean } | null) => {
    try {
      resolveCanonicalEdielPolicy({ ...input, capabilityActivation: activation } as Parameters<typeof resolveCanonicalEdielPolicy>[0])
      return false
    } catch (error) {
      return /ediel_energy_sharing_activation_held/.test(String((error as Error).message))
    }
  }
  it('håller energidelning utan belagd DGI-roll och släpper spärren med den', () => {
    expect(held()).toBe(true)
    expect(held(null)).toBe(true)
    expect(held({ dgiRoleVerified: false })).toBe(true)
    // Med verifierad roll stoppar inte förmågespärren; övriga policykontroller gäller som vanligt.
    expect(held({ dgiRoleVerified: true })).toBe(false)
  })
  it('håller före ikraftträdandet även med verifierad roll', () => {
    expect(() => resolveCanonicalEdielPolicy({ ...input, referenceDate: '2026-12-31', capabilityActivation: { dgiRoleVerified: true } } as Parameters<typeof resolveCanonicalEdielPolicy>[0]))
      .toThrow(/ediel_energy_sharing_activation_held:before_effective_date/)
  })
})
