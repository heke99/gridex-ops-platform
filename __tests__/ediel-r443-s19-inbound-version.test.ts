import { expect, it, vi } from 'vitest'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const input = {
  family: 'PRODAT', messageCode: 'Z14', subtypeOrReasonCode: 'S19',
  direction: 'inbound' as const, referenceDate: '2027-04-01', associationAssignedCode: 'E2SE6A',
}
const hold = 'ediel_energy_sharing_activation_held:activation_evidence_missing'

it('does not replace legacy subtype diagnostics with a P27 activation decision', () => {
  expect(() => resolveCanonicalEdielPolicy(input)).not.toThrow(hold)
})
it('keeps explicit requests, current UNH, unrecognised UNH and outbound under the admission hold', () => {
  for (const delta of [{ requestedCapability: 'energy_sharing' as const }, { associationAssignedCode: 'E2SE7A' },
    { associationAssignedCode: 'UNKNOWN' }, { direction: 'outbound' as const }]) {
    expect(() => resolveCanonicalEdielPolicy({ ...input, ...delta })).toThrow(hold)
  }
})
