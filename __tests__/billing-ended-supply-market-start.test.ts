// Billing underlay: an ended supply period is bounded by its exact market start,
// as an ending period already is. Hours before the market start had no supply.
import { describe, expect, it } from 'vitest'
import { edielNormalTimeMonth, segmentBounds } from '@/lib/billing/underlayIntervals'

const monthStart = '2026-08-31T22:00:00.000Z'
const monthEnd = '2026-09-30T22:00:00.000Z'
const normal = edielNormalTimeMonth('2026-09')
const ended = {
  status: 'ended', source: 'ediel_qualified_source', source_message_id: 'z04', source_end_message_id: 'z06',
  start_date: '2026-09-10', end_date: '2026-09-20',
  market_start_at: '2026-09-10T05:00:00Z', market_end_at: '2026-09-20T22:00:00Z',
}

describe('ended supply period market start', () => {
  it('does not bill hours between the civil start and the market start', () => {
    expect(segmentBounds(ended, monthStart, monthEnd, normal)).toEqual({
      start: '2026-09-10T05:00:00Z', end: '2026-09-20T22:00:00Z', missingMarketEnd: false,
    })
  })

  it('matches the ending period for the same exact window', () => {
    const ending = segmentBounds({ ...ended, status: 'ending' }, monthStart, monthEnd, normal)
    expect(segmentBounds(ended, monthStart, monthEnd, normal)).toEqual(ending)
  })

  it('keeps the civil start when the market start is earlier or equal', () => {
    for (const market of ['2026-09-09T22:00:00Z', '2026-09-01T00:00:00Z']) {
      expect(segmentBounds({ ...ended, market_start_at: market }, monthStart, monthEnd, normal).start)
        .toBe('2026-09-09T22:00:00.000Z')
    }
  })

  // Månaden före fakturerades i svensk normaltid medan leveransen pågick. Med svensk midnatt
  // här skulle månadens första timme faktureras en gång till.
  it('keeps the normal time month start for a period that began in an earlier month', () => {
    expect(segmentBounds({ ...ended, start_date: '2026-07-01', market_start_at: '2026-07-01T05:00:00Z' }, monthStart, monthEnd, normal).start)
      .toBe(normal.start)
  })

  it('ignores a malformed or timezone-free market start instead of widening or guessing', () => {
    for (const market of [null, 'invalid', '2026-09-10T05:00:00']) {
      expect(segmentBounds({ ...ended, market_start_at: market }, monthStart, monthEnd, normal).start)
        .toBe('2026-09-09T22:00:00.000Z')
    }
  })
})
