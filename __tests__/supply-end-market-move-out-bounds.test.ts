// finding: ägarbeslut 2026-12-19 punkt 10 — leveransslut (begränsat till avtalsslut samma dag)
// Leveransen faktureras fram till det Ediel-bekräftade marknadsslutet när det ligger efter leveransperiodens
// kalenderslut, men aldrig efter avtalets slut: faktureringsslut = min(marknadsslut, avtalsslut). När kunden har
// flyttat ut tidigare faktureras bara fram till utflyttningsdagen. Utan känt avtalsslut förlängs inte leveransen.
import { describe, expect, it } from 'vitest'
import { edielNormalTimeMonth, segmentBounds, type SegmentEndCaps } from '@/lib/billing/underlayIntervals'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

const november = stockholmMonthBounds('2026-11')
const december = stockholmMonthBounds('2026-12')
// Civil end 10 November (to 11 November 00:00 local = 10 Nov 23:00Z); the market (Z05) ends 16 November 00:00 local.
const ended = {
  status: 'ended', source: 'ediel_qualified_source', source_message_id: 'z04', source_end_message_id: 'z05',
  start_date: '2026-01-01', end_date: '2026-11-10',
  market_start_at: '2025-12-31T23:00:00Z', market_end_at: '2026-11-15T23:00:00Z',
}
const CIVIL_END = '2026-11-10T23:00:00.000Z', MARKET_END = '2026-11-15T23:00:00Z'
// Contract running past the market end unless a case says otherwise.
const LATE_CONTRACT = '2026-11-30'
const bounds = (period: Record<string, unknown>, caps: SegmentEndCaps = { contractEndDate: LATE_CONTRACT }, month = november) =>
  segmentBounds(period, month.start, month.end, edielNormalTimeMonth(month === november ? '2026-11' : '2026-12'), caps)

describe('supply end: market end later than the civil end, capped at the contract end', () => {
  it('market end before the contract end: bills up to the confirmed market end', () => {
    expect(bounds(ended)).toEqual({ start: november.start, end: MARKET_END, missingMarketEnd: false })
    expect(bounds(ended, { contractEndDate: '2026-11-15' }).end).toBe(MARKET_END)
  })

  it('market end after the contract end: stops at the contract end', () => {
    expect(bounds(ended, { contractEndDate: '2026-11-13' }))
      .toEqual({ start: november.start, end: '2026-11-13T23:00:00.000Z', missingMarketEnd: false })
  })

  it('does not extend when the contract ends on or before the civil end, or its end is unknown', () => {
    expect(bounds(ended, { contractEndDate: '2026-11-10' }).end).toBe(CIVIL_END)
    expect(bounds(ended, { contractEndDate: '2026-11-08' }).end).toBe(CIVIL_END)
    expect(bounds(ended, {}).end).toBe(CIVIL_END)
    expect(bounds(ended, { contractEndDate: null }).end).toBe(CIVIL_END)
    expect(segmentBounds(ended, november.start, november.end, edielNormalTimeMonth('2026-11')).end).toBe(CIVIL_END)
  })

  it('bills only up to the move-out day when the customer moved out earlier', () => {
    expect(bounds(ended, { contractEndDate: LATE_CONTRACT, moveOutDate: '2026-11-12' }))
      .toEqual({ start: november.start, end: '2026-11-12T23:00:00.000Z', missingMarketEnd: false })
    expect(bounds(ended, { contractEndDate: '2026-11-14', moveOutDate: '2026-11-12' }).end).toBe('2026-11-12T23:00:00.000Z')
  })

  it('never bills after a move-out on or before the civil end', () => {
    expect(bounds(ended, { contractEndDate: LATE_CONTRACT, moveOutDate: '2026-11-10' }))
      .toEqual({ start: november.start, end: CIVIL_END, missingMarketEnd: false })
    expect(bounds(ended, { contractEndDate: LATE_CONTRACT, moveOutDate: '2026-11-05' }).end).toBe('2026-11-05T23:00:00.000Z')
  })

  it('keeps the earlier of market end and contract end when the move-out is after both', () => {
    expect(bounds(ended, { contractEndDate: LATE_CONTRACT, moveOutDate: '2026-11-20' }).end).toBe(MARKET_END)
    expect(bounds(ended, { contractEndDate: '2026-11-13', moveOutDate: '2026-11-14' }).end).toBe('2026-11-13T23:00:00.000Z')
  })

  it('stops at the month end and continues in the next month up to the earlier of market and contract end', () => {
    const intoDecember = { ...ended, end_date: '2026-11-28', market_end_at: '2026-12-02T23:00:00Z' }
    expect(bounds(intoDecember).end).toBe(november.end)
    expect(bounds(intoDecember, { contractEndDate: '2026-12-31' }, december))
      .toEqual({ start: december.start, end: '2026-12-02T23:00:00Z', missingMarketEnd: false })
    expect(bounds(intoDecember, { contractEndDate: '2026-12-01' }, december).end).toBe('2026-12-01T23:00:00.000Z')
    // Contract ending with November: nothing is billed in December.
    expect(bounds(intoDecember, { contractEndDate: '2026-11-30' }, december).end).toBe(december.start)
    expect(bounds(intoDecember, { contractEndDate: '2026-12-31', moveOutDate: '2026-11-30' }, december).end).toBe(december.start)
  })

  it('keeps the earlier market end and the civil end when they are not later', () => {
    expect(bounds({ ...ended, market_end_at: '2026-11-08T23:00:00Z' })).toEqual({
      start: november.start, end: '2026-11-08T23:00:00Z', missingMarketEnd: false,
    })
    expect(bounds({ ...ended, market_end_at: '2026-11-10T23:00:00Z' }).end).toBe(CIVIL_END)
  })

  it('does not extend an ending period whose market end is not yet confirmed as ended', () => {
    expect(bounds({ ...ended, status: 'ending' }).end).toBe(CIVIL_END)
  })
})
