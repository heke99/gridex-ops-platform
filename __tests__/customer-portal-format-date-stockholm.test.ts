// masterplan: P04, TERM03.03
import { describe, expect, it } from 'vitest'
import { formatDate, formatPeriod } from '@/lib/customer-portal/format'

describe('customer portal formatDate uses Europe/Stockholm', () => {
  it('rolls UTC 23:30 on 31 Oct to 1 Nov (CET)', () => {
    // 2026-10-31T23:30Z = 2026-11-01 00:30 CET
    expect(formatDate('2026-10-31T23:30:00Z')).toBe('2026-11-01')
  })
  it('summer time boundary: 2026-06-30T22:30Z is 1 Jul in CEST', () => {
    expect(formatDate('2026-06-30T22:30:00Z')).toBe('2026-07-01')
    expect(formatDate('2026-06-30T21:59:00Z')).toBe('2026-06-30')
  })
  it('DST end 2026-10-25: day boundary follows local midnight', () => {
    expect(formatDate('2026-10-24T22:00:00Z')).toBe('2026-10-25')
    expect(formatDate('2026-10-25T22:59:00Z')).toBe('2026-10-25')
    expect(formatDate('2026-10-25T23:00:00Z')).toBe('2026-10-26')
  })
  it('DST start: 2026-03-28 23:30Z is 29 Mar 00:30 CET', () => {
    expect(formatDate('2026-03-28T23:30:00Z')).toBe('2026-03-29')
  })
  it('date-only values are unchanged and independent of process TZ', () => {
    expect(formatDate('2026-11-01')).toBe('2026-11-01')
    expect(formatPeriod('2026-10-31T23:30:00Z', null)).toBe('2026-11-01 – —')
  })
  it('keeps placeholders and unparsable input', () => {
    expect(formatDate(null)).toBe('—')
    expect(formatDate('x')).toBe('x')
  })
})
