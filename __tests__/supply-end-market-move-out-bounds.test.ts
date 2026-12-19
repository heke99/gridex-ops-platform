// finding: ägarbeslut 2026-12-19 punkt 10 — leveransslut
// Leveransen faktureras fram till det Ediel-bekräftade marknadsslutet när det ligger efter avtalets och
// leveransperiodens kalenderslut, utom när kunden har flyttat ut före marknadsslutet: då faktureras bara fram
// till utflyttningsdagen. Det faktureras aldrig efter utflyttningen.
import { describe, expect, it } from 'vitest'
import { edielNormalTimeMonth, segmentBounds } from '@/lib/billing/underlayIntervals'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

const november = stockholmMonthBounds('2026-11')
const december = stockholmMonthBounds('2026-12')
// Civil end 10 November (to 11 November 00:00 local = 10 Nov 23:00Z); the market (Z05) ends 16 November 00:00 local.
const ended = {
  status: 'ended', source: 'ediel_qualified_source', source_message_id: 'z04', source_end_message_id: 'z05',
  start_date: '2026-01-01', end_date: '2026-11-10',
  market_start_at: '2025-12-31T23:00:00Z', market_end_at: '2026-11-15T23:00:00Z',
}
const bounds = (period: Record<string, unknown>, moveOut?: string | null, month = november) =>
  segmentBounds(period, month.start, month.end, edielNormalTimeMonth(month === november ? '2026-11' : '2026-12'), moveOut)

describe('supply end: market end later than the civil end', () => {
  it('bills up to the confirmed market end and keeps the civil end for the contract coverage', () => {
    expect(bounds(ended)).toEqual({
      start: november.start, end: '2026-11-15T23:00:00Z', missingMarketEnd: false, coverageEnd: '2026-11-10T23:00:00.000Z',
    })
  })

  it('bills only up to the move-out day when the customer moved out before the market end', () => {
    expect(bounds(ended, '2026-11-12')).toEqual({
      start: november.start, end: '2026-11-12T23:00:00.000Z', missingMarketEnd: false, coverageEnd: '2026-11-10T23:00:00.000Z',
    })
  })

  it('never bills after a move-out on or before the civil end', () => {
    expect(bounds(ended, '2026-11-10')).toEqual({ start: november.start, end: '2026-11-10T23:00:00.000Z', missingMarketEnd: false })
    expect(bounds(ended, '2026-11-05')).toEqual({ start: november.start, end: '2026-11-05T23:00:00.000Z', missingMarketEnd: false })
  })

  it('keeps the market end when the move-out is after it', () => {
    expect(bounds(ended, '2026-11-20').end).toBe('2026-11-15T23:00:00Z')
  })

  it('stops at the month end and continues in the next month up to the market end', () => {
    const intoDecember = { ...ended, end_date: '2026-11-28', market_end_at: '2026-12-02T23:00:00Z' }
    expect(bounds(intoDecember).end).toBe(november.end)
    expect(bounds(intoDecember, null, december)).toEqual({
      start: december.start, end: '2026-12-02T23:00:00Z', missingMarketEnd: false, coverageEnd: '2026-11-28T23:00:00.000Z',
    })
    expect(bounds(intoDecember, '2026-11-30', december).end).toBe(december.start)
  })

  it('keeps the earlier market end and the civil end when they are not later', () => {
    expect(bounds({ ...ended, market_end_at: '2026-11-08T23:00:00Z' })).toEqual({
      start: november.start, end: '2026-11-08T23:00:00Z', missingMarketEnd: false,
    })
    expect(bounds({ ...ended, market_end_at: '2026-11-10T23:00:00Z' }).end).toBe('2026-11-10T23:00:00.000Z')
  })

  it('does not extend an ending period whose market end is not yet confirmed as ended', () => {
    expect(bounds({ ...ended, status: 'ending' }).end).toBe('2026-11-10T23:00:00.000Z')
  })
})
