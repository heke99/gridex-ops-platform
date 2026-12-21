// QB25 R9/R10 follow-up: a contract stores its notice period in days OR in months. Every reader
// that derives a date or a decision from it uses the stored unit; days are never shown or counted
// as "no notice period".
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { getLifecycleSummary } from '@/components/admin/customers/contracts/helpers'
import { buildContractPayload } from '@/lib/cis/db-shared'
import { contractCommitment } from '@/lib/customer-contracts/commitment'
import { deriveContractEndsAt, getContractLifecycleSummary } from '@/lib/customer-contracts/lifecycle'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'

const TODAY = '2027-02-01'
const base = { id: 'k1', status: 'active', contract_type: 'variable_monthly' }

describe('takeover decision', () => {
  it('a notice period in days requires a takeover, as one in months does', () => {
    expect(contractCommitment({ ...base, notice_days: 30 }, TODAY)).toMatchObject({ noticeDays: 30, noticeMonths: null, requiresTakeover: true })
    expect(contractCommitment({ ...base, notice_months: 1 }, TODAY)).toMatchObject({ noticeDays: null, noticeMonths: 1, requiresTakeover: true })
  })

  it('zero days, or an ended contract, carries no notice period', () => {
    expect(contractCommitment({ ...base, notice_days: 0 }, TODAY)).toMatchObject({ noticeDays: null, noticeMonths: null, requiresTakeover: false })
    expect(contractCommitment({ ...base, status: 'terminated', notice_days: 30 }, TODAY)).toMatchObject({ noticeDays: null, requiresTakeover: false })
  })
})

describe('end date after a registered notice', () => {
  // 31 January + 30 days = 2 March; + 1 month = 28 February.
  it('counts calendar days for a period in days and calendar months for one in months', () => {
    const days = { startsAt: '2026-01-01', terminationNoticeDate: '2027-01-31', noticeDays: 30 }
    const months = { startsAt: '2026-01-01', terminationNoticeDate: '2027-01-31', noticeMonths: 1 }
    expect(deriveContractEndsAt(days)).toBe('2027-03-02')
    expect(getContractLifecycleSummary(days, TODAY)).toMatchObject({ noticeEffectiveEndDate: '2027-03-02', effectiveEndDate: '2027-03-02' })
    expect(deriveContractEndsAt(months)).toBe('2027-02-28')
    expect(getContractLifecycleSummary(months, TODAY)).toMatchObject({ noticeEffectiveEndDate: '2027-02-28', effectiveEndDate: '2027-02-28' })
  })

  it('the binding end wins when it is later than the notice in days', () => {
    expect(deriveContractEndsAt({ startsAt: '2026-06-01', bindingMonths: 12, terminationNoticeDate: '2027-01-31', noticeDays: 30 })).toBe('2027-06-01')
  })

  it('the customer card and the operations payload pass the days on', () => {
    const contract = { ...base, starts_at: '2026-01-01', termination_notice_date: '2027-01-31', notice_months: null, notice_days: 30 } as unknown as CustomerContractRow
    expect(getLifecycleSummary(contract)).toMatchObject({ effectiveEndDate: '2027-03-02' })
    expect(buildContractPayload(contract).contract).toMatchObject({
      notice_months: null, notice_days: 30, lifecycle_summary: { effectiveEndDate: '2027-03-02' },
    })
    expect(buildContractPayload({ ...contract, notice_days: null, notice_months: 1 }).contract).not.toHaveProperty('notice_days')
  })
})
