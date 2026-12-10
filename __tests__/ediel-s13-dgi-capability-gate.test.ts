// ediel-defect: S13-DGI-FORMAGESPARR (rättningsplanen 2026-12-07, steg 13)
// Energidelning som DGI släpps först när rollen är verifierad och ikraftträdandet passerats.
import { describe, expect, it } from 'vitest'
import { assertEdielFutureCapabilityHeld } from '@/lib/ediel/core/futureCapabilityPolicy'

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
