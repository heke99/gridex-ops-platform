// ediel-defect: S13-DGI-FORMAGESPARR (rättningsplanen 2026-12-07, steg 13)
// Energidelning som DGI släpps först när ikraftträdandet passerats och bolaget har ett eget
// lagrat aktiveringsbevis (R44.3 J09/Sak.S01/G17). En flagga utan bevis släpper aldrig.
import { describe, expect, it } from 'vitest'
import { assertEdielFutureCapabilityHeld } from '@/lib/ediel/core/futureCapabilityPolicy'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'

const evidence = { activationId: 'a', companyId: 'company-a', environment: 'test', role: 'DGI', purpose: 'energy_sharing',
  quarterMeteringVerified: true, testedFamilies: ['PRODAT', 'APERAK'], testedMessages: ['Z13', 'Z14', 'Z15', 'Z18'], testedAssociationCode: 'E2SE6A', effectiveFrom: '2027-01-01', revoked: false }
const verified = { dgiRoleVerified: true, companyId: 'company-a', environment: 'test', evidence }

describe('förmågespärren för energidelning som DGI', () => {
  it('släpps med bolagets eget bevis från ikraftträdandet', () => {
    expect(() => assertEdielFutureCapabilityHeld('energy_sharing', '2027-01-01', verified)).not.toThrow()
  })
  it('hålls med enbart flaggan, utan bolagets bevis', () => {
    expect(() => assertEdielFutureCapabilityHeld('energy_sharing', '2027-01-01', { dgiRoleVerified: true })).toThrow(/held:activation_evidence_missing/)
  })
  it('hålls före ikraftträdandet även med bevis', () => {
    expect(() => assertEdielFutureCapabilityHeld('energy_sharing', '2026-12-31', verified)).toThrow(/held:before_effective_date/)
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
  const held = (activation?: Parameters<typeof assertEdielFutureCapabilityHeld>[2]) => {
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
    expect(held({ dgiRoleVerified: true })).toBe(true)
    // Med bolagets bevis för dagens version stoppar inte förmågespärren; övriga policykontroller gäller som vanligt.
    expect(held({ ...verified, evidence: { ...evidence, testedAssociationCode: 'E2SE7A', effectiveFrom: '2027-04-01' } })).toBe(false)
  })
  it('håller före ikraftträdandet även med verifierad roll', () => {
    expect(() => resolveCanonicalEdielPolicy({ ...input, referenceDate: '2026-12-31', capabilityActivation: verified } as Parameters<typeof resolveCanonicalEdielPolicy>[0]))
      .toThrow(/ediel_energy_sharing_activation_held:before_effective_date/)
  })
})
