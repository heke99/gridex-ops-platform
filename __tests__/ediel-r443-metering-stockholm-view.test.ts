import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { MeteringValueRow } from '@/lib/cis/types'
import { MeteringValuesTable } from '@/app/admin/metering/_components'

vi.mock('@/app/admin/cis/actions', () => ({ ingestMeteringValueAction: vi.fn(), updateGridOwnerDataRequestStatusAction: vi.fn() }))
vi.mock('@/app/admin/ediel/actions', () => ({ prepareUtiltsE73Action: vi.fn() }))
vi.mock('@/lib/admin/meteringBusinessData', () => ({ METERING_REQUEST_ROW_LIMIT: 80 }))

function renderReading(readAt: string, start: string, end: string | null) {
  const value: MeteringValueRow = {
    id: 'value', customer_id: 'customer', site_id: null, metering_point_id: 'point',
    source_request_id: null, grid_owner_id: null, reading_type: 'consumption', value_kwh: 1,
    quality_code: null, read_at: readAt, period_start: start, period_end: end,
    source_system: 'ediel', raw_payload: {}, created_at: readAt, created_by: null,
  }
  const html = renderToStaticMarkup(createElement(MeteringValuesTable, { values: [value] }))
  return Array.from(html.matchAll(/<time datetime="([^"]+)">([^<]+)<\/time>/gi), match => match.slice(1))
}

it.each([
  ['2027-07-01', '12:00', '11:45', '12:15'],
  ['2027-01-01', '11:00', '10:45', '11:15'],
])('PROV.A29 renders readings and periods in Stockholm while preserving original offsets on %s', (date, read, start, end) => {
  const readAt = date + 'T11:00:00+0100'
  const from = date + 'T10:45:00+0100'
  const to = date + 'T11:15:00+0100'
  expect(renderReading(readAt, from, to)).toEqual([
    [readAt, date + ' ' + read], [from, date + ' ' + start], [to, date + ' ' + end],
  ])
})

it('PROV.A29 leaves calendar dates unchanged across local midnight and omits absent timestamps', () => {
  expect(renderReading('2027-06-30T22:00:00Z', '2027-06-30', null)).toEqual([
    ['2027-06-30T22:00:00Z', '2027-07-01 00:00'], ['2027-06-30', '2027-06-30'],
  ])
})

it('R18 distinguishes a quarter spanning the repeated Stockholm hour and both occurrences of 02:00', () => {
  const first = '2027-10-31T00:00:00Z'
  const start = '2027-10-31T00:45:00Z'
  const second = '2027-10-31T01:00:00Z'
  expect(renderReading(first, start, second)).toEqual([
    [first, '2027-10-31 02:00 UTC+02:00'],
    [start, '2027-10-31 02:45 UTC+02:00'],
    [second, '2027-10-31 02:00 UTC+01:00'],
  ])
})
