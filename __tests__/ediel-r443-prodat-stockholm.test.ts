import * as policy from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { buildZ09Segments } from '@/lib/ediel/prodat/builders/z09'
import { prodatMessageTypeToken } from '@/lib/ediel/prodat/registry'
import { describe, expect, it, vi } from 'vitest'
import { renderProdat, renderProdat26A } from '@/lib/ediel/prodat/engine'
import { buildProfiledProdatSegments } from '@/lib/ediel/prodat/builders/profileRenderer'
import type { ProdatEngineInput } from '@/lib/ediel/prodat/types'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

// BD-01. The switch is at Swedish midnight. Neither edition permits sending S19 here.
describe.each(['Z13', 'Z18'] as const)('%s S19 at the P27 boundary', code => {
  const actor = { senderEdielId: '21660', receiverEdielId: '54321' }
  const context = {
    code, ...actor, legalSenderId: '12345', reasonForTransaction: 'S19',
    bgmReference: 'DOC', transactionReference: 'LINE', customerName: 'Test', meterPointId: '735123456789012345',
  }
  const unknown = 'prodat_subtype_unknown:S19'
  const held = 'ediel_energy_sharing_activation_held:activation_evidence_missing'
  it.each([
    ['2027-03-31T21:59:59Z', unknown],
    ['2027-03-31T22:00:00Z', held],
    ['2027-04-01T01:59:59+02:00', held],
    ['2027-04-01T00:00:00Z', held],
  ])('checks all three policy entry points at %s', (instant, expected) => {
    const input: ProdatEngineInput = {
      code, actor, context, mode: 'test', generatedAt: new Date(instant),
      route: { applicationReference: '23-DGI-PRODAT' },
      version: { selectedVersion: 'E2SE7A', messageTypeToken: prodatMessageTypeToken('E2SE7A') },
    }
    expect.soft(() => renderProdat(input)).toThrow(expected)
    expect.soft(() => renderProdat26A(input)).toThrow(expected)
    expect.soft(() => buildProfiledProdatSegments(input)).toThrow(expected)
  })
})

it.each([
  ['2026-12-31T22:59:59Z', '2026-12-31'],
  ['2026-12-31T23:00:00Z', '2027-01-01'],
  ['2027-03-31T22:00:00Z', '2027-04-01'],
])('direct Z09 builder selects Swedish policy date at %s', (instant, expected) => {
  const selector = vi.spyOn(policy, 'resolveCanonicalEdielPolicy').mockImplementationOnce(() => {
    throw Error('policy selected')
  })
  try {
    expect(() => buildZ09Segments({
      generatedAt: new Date(instant), mode: 'test',
      context: {
        code: 'Z09', senderEdielId: '21660', receiverEdielId: '54321', legalSenderId: '12345',
        reasonForTransaction: 'Z27', bgmReference: 'DOC', transactionReference: 'LINE',
        customerName: 'Test', meterPointId: '735123456789012345',
      },
    })).toThrow('policy selected')
    expect(selector).toHaveBeenCalledWith(expect.objectContaining({ messageCode: 'Z09', referenceDate: expected }))
  } finally {
    selector.mockRestore()
  }
})
