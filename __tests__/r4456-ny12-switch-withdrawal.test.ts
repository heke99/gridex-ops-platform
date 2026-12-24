// r4456: NY.12
import { describe, expect, it } from 'vitest'
import { assessWithdrawal } from '@/lib/customer-cases/engine'
import { assessSwitchWithdrawal } from '@/lib/customer-operations/switchWithdrawal'

const contract = {
  signed_at: '2026-03-10T12:00:00Z',
  is_distance_agreement: true,
  withdrawal_information_sent_at: '2026-03-15T23:15:00Z',
  withdrawal_deadline_at: '2026-03-24T22:59:59.999Z',
}

describe('NY.12', () => {
  it('uses the Swedish notification day across DST even when the stored cutoff is earlier', () => {
    expect(assessSwitchWithdrawal(contract, '2026-04-02')).toMatchObject({
      lastRecallDay: '2026-03-29', lastWithdrawalDay: '2026-03-30', blocked: true,
    })
    expect(assessSwitchWithdrawal(contract, '2026-04-03')).toMatchObject({
      lastRecallDay: '2026-03-30', lastWithdrawalDay: '2026-03-30', blocked: false,
    })
  })

  it('preserves a longer deadline and does not shorten it when notification precedes signing', () => {
    expect(assessSwitchWithdrawal({ ...contract, withdrawal_deadline_at: '2026-03-31' }, '2026-04-03')?.blocked).toBe(true)
    expect(assessSwitchWithdrawal({ ...contract, signed_at: '2026-03-17T10:00:00Z' }, '2026-04-03')?.blocked).toBe(true)
  })

  it('requires a date and evidence of notification for a distance agreement', () => {
    expect(assessSwitchWithdrawal({ ...contract, withdrawal_information_sent_at: null }, '2026-04-03')?.blocked).toBe(true)
    expect(assessSwitchWithdrawal(contract, null)?.blocked).toBe(true)
    expect(assessSwitchWithdrawal({ is_distance_agreement: false }, null)).toBeNull()
  })

  it('requires a cancellation draft for a sent switch on timely withdrawal', () => {
    const now = new Date('2026-03-26T08:00:00Z')
    expect(assessWithdrawal({
      caseType: 'withdrawal', isDistanceAgreement: true, agreementCreatedAt: contract.signed_at,
      withdrawalInformationSentAt: contract.withdrawal_information_sent_at,
      deliveryStartAt: '2026-04-14T22:00:00Z', prodatSentAt: '2026-03-18T07:00:00Z', switchSubtype: 'L', now,
    })).toMatchObject({ withdrawalPossible: true, cancellationRequired: true, cancellationStatus: 'draft_required' })
  })
})

it('uses the signed online deadline when no separate notice was registered', () => {
  const online = { ...contract, withdrawal_information_sent_at: null, signature_snapshot_sha256: 'a'.repeat(64) }
  expect(assessSwitchWithdrawal(online, '2026-03-28')).toMatchObject({
    lastWithdrawalDay: '2026-03-24', lastRecallDay: '2026-03-24', blocked: false,
  })
  expect(assessSwitchWithdrawal({ is_distance_agreement: true }, null, 'business')).toBeNull()
})
