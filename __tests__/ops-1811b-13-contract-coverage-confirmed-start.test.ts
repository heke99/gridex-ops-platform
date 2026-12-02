// finding: OPS-1811B-13
import { describe, expect, it } from 'vitest'
import * as engine from '@/lib/billing/underlayEngine'
import { resolveContractStartDate } from '@/lib/customer-contracts/operationalDates'

// January 20 to 21 (Stockholm civil days).
const segmentStart = '2026-01-19T23:00:00.000Z'
const segmentEnd = '2026-01-20T23:00:00.000Z'
const covers = (contract: Record<string, unknown>) =>
  (engine as unknown as { contractCoversSegment: (c: Record<string, unknown>, s: string, e: string) => boolean })
    .contractCoversSegment({ status: 'active', ...contract }, segmentStart, segmentEnd)

describe('contract coverage uses the confirmed or actual start, never the planned start', () => {
  it('covers delivery that the switch confirmed earlier than the planned start', () => {
    expect(covers({ starts_at: '2026-02-01', confirmed_start_date: '2026-01-15' })).toBe(true)
    expect(covers({ starts_at: '2026-02-01', actual_start_date: '2026-01-15' })).toBe(true)
    expect(covers({ starts_at: '2026-02-01', grid_owner_confirmed_start_at: '2026-01-15' })).toBe(true)
  })

  it('does not cover delivery before a confirmed start even when the planned start is earlier', () => {
    expect(covers({ starts_at: '2026-01-01', confirmed_start_date: '2026-01-25' })).toBe(false)
    expect(covers({ starts_at: '2026-01-01', actual_start_date: '2026-01-25', confirmed_start_date: '2026-01-10' })).toBe(false)
  })

  it('leaves the start bound to the confirmed supply period when the contract has no confirmed date', () => {
    expect(covers({ starts_at: '2026-02-01' })).toBe(true)
  })

  it('holds an invalid authoritative start instead of downgrading to the planned start', () => {
    expect(covers({ starts_at: '2026-01-01', actual_start_date: '2026-02-30' })).toBe(false)
  })

  it('keeps the planned start for preview information only', () => {
    expect(resolveContractStartDate({ starts_at: '2026-02-01' }, 'planning')).toBe('2026-02-01')
    expect(resolveContractStartDate({ starts_at: '2026-02-01' }, 'confirmed')).toBeNull()
  })
})
