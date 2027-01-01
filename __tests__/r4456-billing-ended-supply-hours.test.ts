// r4456: PM.10, NY.63
// En leverans som bekräftats via Ediel behåller samma månadsklocka före och efter slutet.
// Varje timme ska ligga i exakt en månad.
import { describe, expect, it } from 'vitest'
import { edielNormalTimeMonth, segmentBounds, type JsonRecord } from '@/lib/billing/underlayIntervals'
import { stockholmDateForInstant, stockholmMonthBounds } from '@/lib/time/stockholm'

const HOUR = 3600_000
const ongoing: JsonRecord = {
  status: 'active', source: 'ediel_qualified_source', source_message_id: 'start', start_date: '2027-05-01', end_date: null,
  market_start_at: '2027-05-01T00:00:00+01:00', market_end_at: null, source_end_message_id: null,
}
const ended = (day: string): JsonRecord => ({
  ...ongoing, status: 'ended', end_date: day, market_end_at: `${day}T00:00:00+01:00`, source_end_message_id: 'slut',
})
function segment(period: JsonRecord, month: string, civil = false) {
  const bounds = stockholmMonthBounds(month)
  return segmentBounds(period, bounds.start, bounds.end, civil ? { start: bounds.start, end: bounds.end } : edielNormalTimeMonth(month))
}
function hours(segments: Array<{ start: string; end: string }>) {
  const billed: number[] = []
  for (const { start, end } of segments) {
    for (let at = Date.parse(start); at < Date.parse(end); at += HOUR) billed.push(at)
  }
  return billed
}
const every = (from: string, until: string) => hours([{ start: from, end: until }])

describe('varje timme i exakt en månad', () => {
  it.each(['2027-07-01', '2027-07-10'])('maj som pågående, juni och juli efter slut %s', day => {
    const billed = hours([segment(ongoing, '2027-05'), segment(ended(day), '2027-06'), segment(ended(day), '2027-07')])
    expect(billed).toEqual(every('2027-05-01T00:00:00+01:00', `${day}T00:00:00+01:00`))
  })

  it('aviserat slut räknas som ett verkställt', () => {
    const ending = { ...ended('2027-07-10'), status: 'ending' }
    for (const month of ['2027-06', '2027-07']) expect(segment(ending, month)).toEqual(segment(ended('2027-07-10'), month))
  })

  it.each(['2027-07-10', '2027-07-01'])('byte mellan två leverantörer %s: den nya tar vid i samma ögonblick', day => {
    const next = { ...ongoing, start_date: day, market_start_at: `${day}T00:00:00+01:00` }
    const billed = hours([
      segment(ended(day), '2027-06'), segment(ended(day), '2027-07'), segment(next, '2027-07'),
    ])
    expect(billed).toEqual(every('2027-06-01T00:00:00+01:00', '2027-08-01T00:00:00+01:00'))
  })

  it.each(['2027-07-01', '2027-07-10'])('mätvärden begärda för svensk kalendermånad, slut %s', day => {
    const billed = hours(['2027-05', '2027-06', '2027-07'].map(month => segment(ended(day), month, true)))
    expect(billed).toEqual(every('2027-05-01T00:00:00+01:00', `${day}T00:00:00+01:00`))
  })

  it.each([
    ['2027-04-01', '2027-03', '2027-04'], ['2027-11-01', '2027-10', '2027-11'], ['2027-12-01', '2027-11', '2027-12'],
  ])('slut %s lämnar ingen rest i nästa månad', (day, last, after) => {
    const period = { ...ended(day), start_date: '2027-01-01', market_start_at: '2027-01-01T00:00:00+01:00' }
    expect(Date.parse(segment(period, last).end)).toBe(Date.parse(`${day}T00:00:00+01:00`))
    const rest = segment(period, after)
    expect(Date.parse(rest.end)).toBeLessThanOrEqual(Date.parse(rest.start))
  })

  it('ingen del får samma svenska datum i båda ändar, för den kan inte sparas', () => {
    for (const day of ['2027-07-01', '2027-07-10']) for (const month of ['2027-06', '2027-07']) for (const civil of [false, true]) {
      const { start, end } = segment(ended(day), month, civil)
      if (Date.parse(end) > Date.parse(start)) expect(stockholmDateForInstant(start)).not.toBe(stockholmDateForInstant(end))
    }
  })
})

describe('motprov: detta ändras inte', () => {
  it('en manuell period följer svensk kalender', () => {
    const manual = { status: 'ended', start_date: '2027-05-01', end_date: '2027-06-30', market_end_at: '2027-06-30T22:00:00Z' }
    expect(segment(manual, '2027-06')).toEqual({
      start: '2027-05-31T22:00:00.000Z', end: '2027-06-30T22:00:00.000Z', missingMarketEnd: false,
    })
  })
  it('ett slut utan marknadsgräns hålls fortfarande', () => {
    expect(segment({ ...ended('2027-07-10'), market_end_at: null }, '2027-07').missingMarketEnd).toBe(true)
  })
  it('vintermånad är oförändrad', () => {
    const period = { ...ended('2027-02-10'), start_date: '2027-01-01', market_start_at: '2027-01-01T00:00:00+01:00' }
    expect(segment(period, '2027-02')).toEqual({
      start: '2027-01-31T23:00:00.000Z', end: '2027-02-10T00:00:00+01:00', missingMarketEnd: false,
    })
  })
})
