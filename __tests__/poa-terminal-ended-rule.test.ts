// One rule for "this fullmakt has ended": rejected, or a derived lifecycle of
// revoked, replaced or expired. savePowerOfAttorney, document activation and
// the integration customer sync all use this helper so their copies cannot
// drift apart.
import { describe, expect, it } from 'vitest'
import {
  powerOfAttorneyEndedState,
  powerOfAttorneyHasEnded,
} from '@/lib/customers/poaReadiness'

const NOW = new Date('2026-12-19T12:00:00Z')

function poa(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'poa-1',
    status: 'signed',
    signed_at: '2026-04-20T10:00:00Z',
    valid_from: '2026-04-20',
    valid_to: null,
    revoked_at: null,
    ...overrides,
  }
}

describe('powerOfAttorneyEndedState / powerOfAttorneyHasEnded', () => {
  it.each([
    ['rejected', { status: 'rejected', signed_at: null }, 'rejected'],
    ['rejected with a revocation time', { status: 'rejected', revoked_at: '2026-06-01T08:00:00Z' }, 'rejected'],
    ['revoked', { status: 'revoked', revoked_at: '2026-06-01T08:00:00Z' }, 'revoked'],
    ['revoked by status without a time', { status: 'revoked' }, 'revoked'],
    ['annulled', { status: 'annulled' }, 'revoked'],
    ['signed with a revocation time', { status: 'signed', revoked_at: '2026-06-01T08:00:00Z' }, 'revoked'],
    ['replaced', { status: 'replaced' }, 'replaced'],
    ['superseded', { status: 'superseded' }, 'replaced'],
    ['signed with a replacement', { status: 'signed', replaced_by_id: 'poa-2' }, 'replaced'],
    ['expired by stored status', { status: 'expired' }, 'expired'],
    ['signed past its last valid day', { status: 'signed', valid_to: '2026-12-18' }, 'expired'],
    ['signed past expires_at', { status: 'signed', expires_at: '2026-12-19T11:59:59Z' }, 'expired'],
    ['draft past its last valid day', { status: 'draft', signed_at: null, valid_to: '2026-12-01' }, 'expired'],
    ['mixed-case stored status', { status: ' Rejected ' }, 'rejected'],
  ])('a %s fullmakt has ended', (_label, overrides, state) => {
    const row = poa(overrides)
    expect(powerOfAttorneyEndedState(row, { now: NOW })).toBe(state)
    expect(powerOfAttorneyHasEnded(row, { now: NOW })).toBe(true)
  })

  it.each([
    ['signed and valid', {}],
    ['signed and valid through today', { valid_to: '2026-12-19' }],
    ['signed but not started yet', { valid_from: '2027-01-01' }],
    ['draft', { status: 'draft', signed_at: null }],
    ['sent', { status: 'sent', signed_at: null }],
    ['pending verification', { status: 'pending_verification', signed_at: null }],
    ['without a status', { status: null, signed_at: null }],
  ])('a %s fullmakt has not ended', (_label, overrides) => {
    const row = poa(overrides)
    expect(powerOfAttorneyEndedState(row, { now: NOW })).toBeNull()
    expect(powerOfAttorneyHasEnded(row, { now: NOW })).toBe(false)
  })

  it('treats a missing row as not ended, so callers decide what absence means', () => {
    expect(powerOfAttorneyEndedState(null)).toBeNull()
    expect(powerOfAttorneyHasEnded(undefined)).toBe(false)
  })

  it('judges validity at the given time', () => {
    const row = poa({ valid_to: '2026-12-19' })
    expect(powerOfAttorneyHasEnded(row, { now: new Date('2026-12-19T22:59:59Z') })).toBe(false)
    expect(powerOfAttorneyHasEnded(row, { now: new Date('2026-12-19T23:00:00Z') })).toBe(true)
  })
})
