// r4456: 18.10, NY.25, PROV.A29, T06, T07
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { MeteringValuesTable } from '@/app/admin/metering/_components'
import { meterRequestBillingMonth } from '@/lib/billing/meterRequestBillingPeriod'
import { clipMeteringRowToSegment, edielNormalTimeMonth, segmentBounds } from '@/lib/billing/underlayIntervals'
import type { MeteringValueRow } from '@/lib/cis/types'
import { observeSwitch } from '@/lib/ediel/operations/switchDeadlines'
import { buildProdatDateSegments } from '@/lib/ediel/prodat/render/dateSegments'
import { prodatMarketMinuteToUtc } from '@/lib/ediel/prodat/render/dates'
import { localEdifactDateTimeToUtc, parseEdifactTimezoneOffsetFromSegments } from '@/lib/ediel/utilts/timezone'
import { evaluateMeteringCompletenessForMonth } from '@/lib/metering/validation'
import { stockholmDateTimeInputToUtc, stockholmMonthBounds } from '@/lib/time/stockholm'
import { createFakeSupabase, type Row } from './helpers/supabaseMock'

vi.mock('@/app/admin/cis/actions', () => ({ ingestMeteringValueAction: vi.fn(), updateGridOwnerDataRequestStatusAction: vi.fn() }))
vi.mock('@/app/admin/ediel/actions', () => ({ prepareUtiltsE73Action: vi.fn() }))
vi.mock('@/lib/admin/meteringBusinessData', () => ({ METERING_REQUEST_ROW_LIMIT: 80 }))
const tables: Record<string, Row[]> = {}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => createFakeSupabase({ tables }).client.from(table),
  rpc: async () => ({ data: {}, error: null }),
} }))

const companies = ['egen', 'uppdrag-A', 'uppdrag-B']
const offset = parseEdifactTimezoneOffsetFromSegments(['DTM+735:?+0100:406'])
const HOUR = 3_600_000
const cases = [
  {
    day: '2027-03-28', next: '2027-03-29', hours: 23, quarters: 92,
    start: '2027-03-27T23:00:00.000Z', end: '2027-03-28T22:00:00.000Z',
    marketHours: 744, monthStart: '2027-02-28T23:00:00.000Z', monthEnd: '2027-03-31T22:00:00.000Z', monthHours: 743,
    received: '2027-03-27T22:30:00Z', due: '2027-03-30',
    displayed: ['01:45', '03:00'],
  }, {
    day: '2027-10-31', next: '2027-11-01', hours: 25, quarters: 100,
    start: '2027-10-30T22:00:00.000Z', end: '2027-10-31T23:00:00.000Z',
    marketHours: 744, monthStart: '2027-09-30T22:00:00.000Z', monthEnd: '2027-10-31T23:00:00.000Z', monthHours: 745,
    received: '2027-10-30T22:30:00Z', due: '2027-11-03',
    displayed: ['02:45 UTC+02:00', '02:00 UTC+01:00'],
  }, {
    day: '2028-02-29', next: '2028-03-01', hours: 24, quarters: 96,
    start: '2028-02-28T23:00:00.000Z', end: '2028-02-29T23:00:00.000Z',
    marketHours: 696, monthStart: '2028-01-31T23:00:00.000Z', monthEnd: '2028-02-29T23:00:00.000Z', monthHours: 696,
    received: '2028-02-28T23:30:00Z', due: '2028-03-03',
    displayed: ['01:45', '02:00'],
  },
]

describe.each(cases)('$day', ({ day, next, hours, quarters, start, end, monthStart, monthEnd, monthHours, marketHours, received, due, displayed }) => {
  const billingMonth = day.slice(0, 7)
  const marketStart = new Date(day + 'T00:00:00+01:00').toISOString()
  const marketEnd = new Date(next + 'T00:00:00+01:00').toISOString()

  const normal = edielNormalTimeMonth(billingMonth)
  // Samma punktnycklar i varje bolag, olika energimängd. Serien täcker också
  // sista marknadstimmen i mars som på skärmen ligger i april.
  beforeAll(() => {
    const values: Row[] = []
    const until = Date.parse(monthStart) + Math.max(monthHours, marketHours) * HOUR
    for (const [index, company] of companies.entries()) {
      for (const [point, step] of [['timme', HOUR], ['kvart', HOUR / 4]] as const) {
        for (let at = Date.parse(monthStart); at < until; at += step) {
          values.push({
            id: String(values.length).padStart(6, '0'), company_id: company, metering_point_id: point,
            customer_id: 'K' + company, supply_period_id: 'period-' + company, direction: 'consumption',
            billing_status: 'billable', billing_gate_status: 'eligible', status: 'current',
            period_start: new Date(at).toISOString(), period_end: new Date(at + step).toISOString(),
            quantity_kwh: (index + 1) * step / HOUR, quality_status: 'final', revision_status: 'current',
          })
        }
      }
    }
    tables.normalized_metering_values_readable_v1 = values
  })

  it.each(companies)('%s har en hel fakturamånad och rätt antal timvärden och kvartar i varje dygn', async companyId => {
    expect(stockholmMonthBounds(billingMonth)).toMatchObject({ start: monthStart, end: monthEnd })
    const request = {
      request_scope: 'meter_values', status: 'received', company_id: companyId, metering_point_id: 'kvart',
      automation_origin: 'metering_market_data_autopilot_v1', automation_key: `meter-values:${companyId}:kvart:${billingMonth}`,
      requested_period_start: monthStart.slice(0, 10), requested_period_end: monthEnd.slice(0, 10),
      request_payload: { billing_month: billingMonth, time_zone: 'Europe/Stockholm', requested_period_start: monthStart, requested_period_end: monthEnd },
    } as const
    expect(meterRequestBillingMonth(request)).toBe(billingMonth)
    expect(meterRequestBillingMonth({ ...request, company_id: 'annat' })).toBeNull()

    const period = { company_id: companyId, status: 'active', source: 'ediel_qualified_source', source_message_id: 'start',
      start_date: billingMonth + '-01', market_start_at: billingMonth + '-01T00:00:00+01:00' }
    const fullMonth = segmentBounds(period, monthStart, monthEnd, normal)
    expect(fullMonth).toEqual({ ...normal, missingMarketEnd: false })
    const lastDay = segmentBounds({ ...period, status: 'ending', source_end_message_id: 'stopp',
      start_date: day, market_start_at: marketStart, end_date: next, market_end_at: marketEnd }, monthStart, monthEnd, normal)
    expect(lastDay).toEqual({ start: marketStart, end: marketEnd, missingMarketEnd: false })
    const clip = (i: number) => clipMeteringRowToSegment({
      period_start: new Date(Date.parse(lastDay.end) + i * HOUR / 4).toISOString(),
      period_end: new Date(Date.parse(lastDay.end) + (i + 1) * HOUR / 4).toISOString(), quantity_kwh: '1.25', unit: 'kWh',
    }, lastDay.start, lastDay.end)
    expect(clip(-1)).toMatchObject({ quantity_kwh: '1.25' })
    expect(clip(0)).toBeNull()

    for (const [point, requiredResolution, count] of [['timme', 'hour', hours], ['kvart', 'quarter_hour', quarters]] as const) {
      const check = (duration: number, expectedPeriod?: { start: string; end: string }) =>
        evaluateMeteringCompletenessForMonth({
          companyId, billingMonth, meteringPoints: [{ meteringPointId: point, requiredResolution, expectedPeriod,
            billingScope: { customerId: 'K' + companyId, supplyPeriodId: 'period-' + companyId, direction: 'consumption', underlayId: 'underlag-' + companyId },
            expectedKwh: duration * (companies.indexOf(companyId) + 1) }],
        })
      const perHour = point === 'kvart' ? 4 : 1
      expect(await check(monthHours)).toMatchObject({ status: 'complete', valueCount: monthHours * perHour, issues: [] })
      expect(await check(marketHours, fullMonth)).toMatchObject({ status: 'complete', valueCount: marketHours * perHour, issues: [] })
      expect(await check(hours, { start, end })).toMatchObject({ status: 'complete', valueCount: count, issues: [] })
      expect(await check(24, lastDay)).toMatchObject({ status: 'complete', valueCount: 24 * perHour, issues: [] })
    }
  })

  it('det andra bolagets samtidiga mätning får inte fylla en lucka i sista kvarten', async () => {
    const values = tables.normalized_metering_values_readable_v1
    tables.normalized_metering_values_readable_v1 = values.filter(v =>
      v.company_id !== 'uppdrag-A' || v.metering_point_id !== 'kvart' || v.period_end !== marketEnd)
    try {
      for (const companyId of companies) {
        const result = await evaluateMeteringCompletenessForMonth({ companyId, billingMonth, meteringPoints: [
          { meteringPointId: 'kvart', requiredResolution: 'quarter_hour', expectedPeriod: { start: marketStart, end: marketEnd } },
        ] })
        if (companyId === 'uppdrag-A') {
          expect(result).toMatchObject({ status: 'incomplete', valueCount: 95,
            issues: [{ code: 'metering_gap', details: { missing_hours: 0.25 } }] })
        } else expect(result).toMatchObject({ status: 'complete', valueCount: 96, issues: [] })
      }
    } finally { tables.normalized_metering_values_readable_v1 = values }
  })

  it.each(companies)('%s har samma midnatt i E66, Z03 och Z08 medan svar följer kalenderdagar', companyId => {
    const startMinute = day.replaceAll('-', '') + '0000'
    const stopMinute = next.replaceAll('-', '') + '0000'
    expect(localEdifactDateTimeToUtc(day + 'T00:00', offset)).toBe(marketStart)
    expect(localEdifactDateTimeToUtc(next + 'T00:00', offset)).toBe(marketEnd)
    expect(prodatMarketMinuteToUtc(startMinute)).toBe(marketStart)
    expect(prodatMarketMinuteToUtc(stopMinute)).toBe(marketEnd)
    const supply = buildProdatDateSegments('Z03', 'L', { contractStartDate: marketStart }, new Date(received))
    const stop = buildProdatDateSegments('Z08', 'H', { contractEndDate: marketEnd }, new Date(received))
    expect(supply.header).toContain('DTM+ZZZ:1:805')
    expect(supply.line).toContain(`DTM+92:${startMinute}:203`)
    expect(stop.line).toContain(`DTM+93:${stopMinute}:203`)

    const scope = { companyId, environment: 'test', switchRequestId: 'switch', pointId: 'kvart', role: 'DDQ',
      legalSenderId: companyId, legalReceiverId: 'nät', originalMessageId: 'original', li: 'rad' } as const
    const basis = { ...scope, status: 'authorized', originalSubtype: 'L', startAt: marketEnd } as const
    expect(observeSwitch(scope, { rule: 'T06', basis })).toMatchObject({ date: day, status: 'watch' })
    const notice = { rule: 'T07', basis: { ...basis, originalSubtype: 'LK' }, received: { ...scope, at: received, reference: 'svar' } } as const
    expect(observeSwitch(scope, notice)).toMatchObject({ date: due, status: 'watch', canSend: false })
    expect(observeSwitch({ ...scope, companyId: 'annat' }, notice)).toMatchObject({ date: null, status: 'investigate' })
  })

  it.each(companies)('%s visar den mottagna kvarten på svenska klockan och bevarar båda tidpunkterna', companyId => {
    const from = localEdifactDateTimeToUtc(day + 'T01:45', offset)!
    const to = localEdifactDateTimeToUtc(day + 'T02:00', offset)!
    const reading = tables.normalized_metering_values_readable_v1.find(v => v.company_id === companyId
      && v.metering_point_id === 'kvart' && v.period_start === from && v.period_end === to)
    expect(reading?.quantity_kwh).toBe((companies.indexOf(companyId) + 1) / 4)
    const value: MeteringValueRow = {
      id: String(reading?.id), company_id: companyId, customer_id: String(reading?.customer_id), site_id: null, metering_point_id: 'kvart',
      source_request_id: null, grid_owner_id: null, reading_type: 'consumption', value_kwh: Number(reading?.quantity_kwh),
      quality_code: null, read_at: to, period_start: from, period_end: to,
      source_system: 'ediel', raw_payload: {}, created_at: to, created_by: null,
    }
    const html = renderToStaticMarkup(createElement(MeteringValuesTable, { values: [value] }))
    expect(html).toContain('K' + companyId)
    const times = Array.from(html.matchAll(/<time datetime="([^"]+)">([^<]+)<\/time>/gi), match => match.slice(1))
    expect(times).toEqual([[to, day + ' ' + displayed[1]], [from, day + ' ' + displayed[0]], [to, day + ' ' + displayed[1]]])
  })
})

it('avvisar ett obefintligt klockslag och kräver ett aktivt val för den dubbla timmen', () => {
  expect(() => stockholmDateTimeInputToUtc('2027-03-28T02:15', null)).toThrow()
  const twice = '2027-10-31T02:15'
  expect(() => stockholmDateTimeInputToUtc(twice, null)).toThrow()
  expect(stockholmDateTimeInputToUtc(twice, '120')).toBe('2027-10-31T00:15:00.000Z')
  expect(stockholmDateTimeInputToUtc(twice, '60')).toBe('2027-10-31T01:15:00.000Z')
  expect(prodatMarketMinuteToUtc('202702290000')).toBeNull()
})
