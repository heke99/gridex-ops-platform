// API01.03: the customer portal DTO shows `expired` from the validity boundary
// (end of valid_to in Europe/Stockholm), not from when the sweep runs.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { publicPortalPowerOfAttorney } from '@/lib/customer-portal/publicDto'

const company = '00000000-0000-4000-8000-0000000000a1'
const row = (extra: Record<string, unknown> = {}) => ({
  id: '00000000-0000-4000-8000-0000000000b1',
  scope: 'supplier_switch',
  status: 'signed',
  signed_at: '2026-06-01T08:00:00Z',
  valid_from: '2026-06-01',
  valid_to: '2026-12-02',
  ...extra,
})
// 2026-12-02 ends at 2026-12-03 00:00 Europe/Stockholm = 2026-12-02T23:00:00Z (winter time).
const boundary = Date.parse('2026-12-02T23:00:00Z')

describe('publicPortalPowerOfAttorney status at the validity boundary', () => {
  afterEach(() => vi.useRealTimers())

  it('is signed 1 ms before the boundary', () => {
    vi.useFakeTimers(); vi.setSystemTime(boundary - 1)
    expect(publicPortalPowerOfAttorney(company, row()).status).toBe('signed')
  })
  it('is expired at and after the boundary', () => {
    vi.useFakeTimers(); vi.setSystemTime(boundary)
    expect(publicPortalPowerOfAttorney(company, row()).status).toBe('expired')
    vi.setSystemTime(boundary + 60_000)
    expect(publicPortalPowerOfAttorney(company, row()).status).toBe('expired')
  })
  it('keeps an explicit revoked status after the boundary', () => {
    vi.useFakeTimers(); vi.setSystemTime(boundary + 60_000)
    expect(publicPortalPowerOfAttorney(company, row({ status: 'revoked', revoked_at: '2026-11-01T10:00:00Z' })).status).toBe('revoked')
  })
})
