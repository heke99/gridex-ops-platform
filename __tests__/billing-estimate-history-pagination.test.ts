import { createClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { estimateFromHistory, estimateMissingConsumption } from '@/lib/billing/consumptionEstimate'

const fixture = vi.hoisted(() => ({
  readings: [] as Array<{ id: string; period_start: string; period_end: string; quantity_kwh: number; quality_status: string; direction: string }>,
  requests: [] as Array<Record<string, string>>,
  cap: 1000,
  cursorFailure: "none" as "none" | "repeat" | "backwards",
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: createClient('http://127.0.0.1:54321', 'inert-history-fixture', {
  auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: false },
  global: { fetch: async (input, options) => {
    const url = new URL(String(input))
    if (url.origin !== 'http://127.0.0.1:54321' || options?.method !== 'GET') throw new Error('Unexpected lookup')
    if (url.pathname.endsWith('/metering_points')) {
      return Response.json({ estimated_annual_consumption_kwh: null, customer_site_id: null, site_id: null })
    }
    if (!url.pathname.endsWith('/normalized_metering_values')) throw new Error('Unexpected table')
    const params = Object.fromEntries(url.searchParams)
    fixture.requests.push(params)
    expect(params).toMatchObject({
      company_id: 'eq.company', metering_point_id: 'eq.point', revision_status: 'eq.current',
    })
    const lower = params.period_end.slice(3), upper = params.period_start.slice(3)
    const after = /^\(period_start\.gt\.([^,]+),and\(period_start\.eq\.([^,]+),id\.gt\.([^,)]+)\)\)$/.exec(params.or ?? '')
    if (params.or && !after) throw new Error('Unrecognized cursor')
    const requestedDirections = /^in\.\(([^)]+)\)$/.exec(params.direction ?? '')?.[1].split(',')
    const minimumQuantity = params.quantity_kwh?.startsWith('gte.') ? Number(params.quantity_kwh.slice(4)) : -Infinity
    const selected = fixture.readings.filter(row =>
      (!requestedDirections || requestedDirections.includes(row.direction)) && row.quantity_kwh >= minimumQuantity &&
      row.period_end > lower && row.period_start < upper &&
      (fixture.cursorFailure !== "none" || !after || row.period_start > after[1] || (row.period_start === after[2] && row.id > after[3])))
    const page = selected.slice(0, Math.min(fixture.cap, Number(params.limit ?? '1000')))
    if (after && fixture.cursorFailure === 'backwards') page.pop()
    const projected = new Set(params.select?.split(',') ?? [])
    return Response.json(page.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => projected.has(key)))))
  } },
}) }))

const stepMs = 900_000
const day = 24 * 60 * 60 * 1_000
const start = Date.parse('2026-10-01T00:00:00.000Z')
const input = { companyId: 'company', meteringPointId: 'point', windows: [{ start, end: start + stepMs }], stepMs }

beforeEach(() => {
  fixture.requests.length = 0
  fixture.cap = 1000
  fixture.cursorFailure = "none"
  const old = Date.parse('2026-03-01T00:00:00.000Z')
  const readings = (first: number, count: number, initialId: number) => Array.from({ length: count }, (_, index) => ({
    id: `48000000-0000-4000-8000-${String(initialId + index).padStart(12, '0')}`,
    period_start: new Date(first + index * stepMs).toISOString(),
    period_end: new Date(first + (index + 1) * stepMs).toISOString(),
    quantity_kwh: 0.25,
    quality_status: 'measured',
    direction: 'consumption',
  }))
  fixture.readings = [...readings(old, 1000, 1), ...readings(start - 28 * day, 2688, 1001)]
})

it.each([[1000, 5], [750, 6]])('reads all recent quarter-hours through a PostgREST cap of %i', async (cap, requestCount) => {
  fixture.cap = cap
  await expect(estimateMissingConsumption(input)).resolves.toMatchObject({
    method: 'recent_four_weeks', estimatedKwh: 0.25,
    referenceStart: '2026-09-03T00:00:00.000Z', referenceEnd: '2026-10-01T00:00:00.000Z',
  })
  expect(fixture.requests).toHaveLength(requestCount)
  expect(fixture.requests.every(params => params.order === 'period_start.asc,id.asc')).toBe(true)
  expect(fixture.requests.filter(params => params.or)).toHaveLength(requestCount - 2)
})

it.each(['repeat', 'backwards'] as const)('rejects a %s cursor before returning a partial estimate', async (mode) => {
  fixture.cursorFailure = mode
  await expect(estimateMissingConsumption(input)).rejects.toThrow('billing_estimate_history_cursor_not_advanced')
  expect(fixture.requests).toHaveLength(3)
})

it('uses metered import history without treating export or credit quantities as consumption', async () => {
  const reference = fixture.readings.slice(-2688).map(row => ({ ...row, direction: 'net_consumption' }))
  const outsideConsumption = reference.flatMap((row, index) =>
    [
      { direction: 'production', quantity_kwh: 4 },
      { direction: 'net_production', quantity_kwh: 8 },
      { direction: 'consumption', quantity_kwh: -3 },
    ].map((source, variant) => ({
      ...row,
      ...source,
      id: `58000000-0000-4000-8000-${String(index * 3 + variant).padStart(12, '0')}`,
    })),
  )
  fixture.readings = [...reference, ...outsideConsumption].sort((left, right) =>
    left.period_start.localeCompare(right.period_start) || left.id.localeCompare(right.id),
  )

  await expect(estimateMissingConsumption(input)).resolves.toMatchObject({
    method: 'recent_four_weeks', estimatedKwh: 0.25,
  })
  expect(fixture.requests.every(params =>
    params.direction === 'in.(consumption,net_consumption)' && params.quantity_kwh === 'gte.0',
  )).toBe(true)

  fixture.readings = fixture.readings.filter(row => row.direction !== 'net_consumption')
  await expect(estimateMissingConsumption(input)).resolves.toBeNull()
})

it('selects gross consumption when both gross and net cover the same hours', async () => {
  const net = fixture.readings.slice(-2688).map((row, index) => ({
    ...row,
    id: `68000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    direction: 'net_consumption',
    quantity_kwh: 0.125,
  }))
  fixture.readings = [...fixture.readings, ...net].sort((left, right) =>
    left.period_start.localeCompare(right.period_start) || left.id.localeCompare(right.id),
  )

  await expect(estimateMissingConsumption(input)).resolves.toMatchObject({
    method: 'recent_four_weeks', estimatedKwh: 0.25,
  })
})

it('uses a complete net stream when gross history is missing coverage', async () => {
  const gross = fixture.readings.slice(-2688)
  const net = gross.map((row, index) => ({
    ...row,
    id: `68000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    direction: 'net_consumption',
    quantity_kwh: 0.125,
  }))
  fixture.readings = [...gross.slice(0, 1344), ...net].sort((left, right) =>
    left.period_start.localeCompare(right.period_start) || left.id.localeCompare(right.id),
  )

  await expect(estimateMissingConsumption(input)).resolves.toMatchObject({
    method: 'recent_four_weeks', estimatedKwh: 0.125,
  })
})

it('does not claim complete history by combining fragments of different directions', async () => {
  const reference = fixture.readings.slice(-2688)
  fixture.readings = [...reference.slice(0, 1344), ...reference.slice(1344).map(row => ({
    ...row, direction: 'net_consumption',
  }))]

  await expect(estimateMissingConsumption(input)).resolves.toBeNull()
})

it('discards a reference with overlapping readings in its selected direction', async () => {
  const reference = fixture.readings.slice(-2688)
  const overlappingHour = {
    ...reference[0],
    id: '68000000-0000-4000-8000-000000000000',
    period_end: reference[3].period_end,
    quantity_kwh: 1,
  }
  fixture.readings = [reference[0], overlappingHour, ...reference.slice(1)]

  await expect(estimateMissingConsumption(input)).resolves.toBeNull()
})


it('uses complete recent history when two gross readings overlap in the prior-year period', async () => {
  const recent = fixture.readings.slice(-2688)
  const priorStart = start - 52 * 7 * day
  const prior = [1, 2].map(index => ({
    ...recent[0],
    id: `68000000-0000-4000-8000-00000000000${index}`,
    period_start: new Date(priorStart).toISOString(),
    period_end: new Date(priorStart + stepMs).toISOString(),
    quantity_kwh: 10,
  }))
  fixture.readings = [...prior, ...recent]

  await expect(estimateMissingConsumption(input)).resolves.toMatchObject({
    method: 'recent_four_weeks', estimatedKwh: 0.25,
  })
})


it('ignores overlap between separately requested gaps and prorates at their edges', async () => {
  const priorStart = start - 52 * 7 * day
  const from = fixture.readings[0]
  const prior = (number: number, fromStep: number, toStep: number, quantity_kwh: number) => ({
    ...from,
    id: `68000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
    period_start: new Date(priorStart + fromStep * stepMs).toISOString(),
    period_end: new Date(priorStart + toStep * stepMs).toISOString(),
    quantity_kwh,
  })
  fixture.readings = [prior(1, 0, 2, 0.5), prior(2, 1, 3, 12), prior(3, 2, 4, 0.75)]
  const windows = [input.windows[0], { start: start + 3 * stepMs, end: start + 4 * stepMs }]

  const result = await estimateMissingConsumption({ ...input, windows })
  expect(result?.method).toBe('same_period_last_year')
  expect(result?.intervals.map(interval => interval.quantity_kwh)).toEqual([0.25, 0.375])
})


it('uses all four weeks for both sides of a reference-week boundary', async () => {
  const firstGap = start + stepMs
  const laterGap = start + 7 * day
  const hour = 4 * stepMs
  const historyStart = start - 28 * day
  const from = fixture.readings[0]
  fixture.readings = Array.from({ length: 673 }, (_, index) => ({
    ...from,
    id: `68000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    period_start: new Date(historyStart + index * hour).toISOString(),
    period_end: new Date(historyStart + (index + 1) * hour).toISOString(),
    quantity_kwh: 1,
  }))
  const windows = [{ start: firstGap, end: firstGap + stepMs }, { start: laterGap, end: laterGap + hour }]

  const result = await estimateMissingConsumption({ ...input, windows, stepMs: hour })
  expect(result?.method).toBe('recent_four_weeks')
  expect(result?.intervals.map(interval => interval.quantity_kwh)).toEqual([0.25, 1])
})

describe('E66 reference history (H 26B p.138)', () => {
  const priorStart = start - 52 * 7 * day
  const prior = (quality_status: string, direction = 'consumption') => ({
    ...fixture.readings[0],
    period_start: new Date(priorStart).toISOString(),
    period_end: new Date(priorStart + stepMs).toISOString(),
    quantity_kwh: 12,
    quality_status,
    direction,
  })
  it.each(['consumption', 'net_consumption'])('excludes temporary E66 %s from last year before choosing a complete recent window', async direction => {
    fixture.readings = [prior('21', direction), ...fixture.readings.slice(-2688)]
    await expect(estimateMissingConsumption(input)).resolves.toMatchObject({
      method: 'recent_four_weeks', estimatedKwh: 0.25,
    })
  })
  it.each([672, 1000])('does not treat a temporary quarter-hour at index %i as zero or final', async index => {
    fixture.readings = fixture.readings.slice(-2688)
    fixture.readings[index].quality_status = '21'
    fixture.cap = 500
    await expect(estimateMissingConsumption(input)).resolves.toBeNull()
  })
  it('uses the annual fallback when one of the four sampled weeks is still temporary', () => {
    const history = fixture.readings.slice(-2688)
    history[672].quality_status = '21'
    const result = estimateFromHistory({ ...input, history, annualKwh: 3000 })
    expect(result?.method).toBe('annual_consumption_profile')
  })
  it('accepts a final replacement covering a temporary interval and keeps ordinary gap tolerance', () => {
    const history = fixture.readings.slice(-2688)
    history[672].quality_status = '21'
    history.splice(1000, 1)
    history.push({ ...history[672], id: 'later', quality_status: 'measured', quantity_kwh: 1.25 })
    expect(estimateFromHistory({ ...input, history, annualKwh: null })).toMatchObject({
      method: 'recent_four_weeks', estimatedKwh: 0.5,
    })
  })
  it('can select complete net consumption when gross history is still temporary', () => {
    const history = [prior('21'), { ...prior('measured', 'net_consumption'), id: 'net', quantity_kwh: 0.75 }]
    expect(estimateFromHistory({ ...input, history, annualKwh: null })).toMatchObject({
      method: 'same_period_last_year', estimatedKwh: 0.75,
    })
  })
  it.each(['21', '56', 'estimated', 'temporary'])('does not use %s in direct historical estimation', status => {
    expect(estimateFromHistory({ ...input, history: [prior(status)], annualKwh: null })).toBeNull()
  })
  it('restores a final current reading in the same interval without excluding zero', async () => {
    fixture.readings = [{ ...prior('measured'), quantity_kwh: 0 }]
    await expect(estimateMissingConsumption(input)).resolves.toMatchObject({
      method: 'same_period_last_year', estimatedKwh: 0,
    })
  })
})

it.each(['56', 'estimated'])('does not use a previous %s estimate to cover a temporary quarter-hour for a new estimate', quality_status => {
  const history = fixture.readings.slice(-2688)
  history[672].quality_status = '21'
  history.push({ ...history[672], id: 'later', quality_status, quantity_kwh: 1.25 })
  expect(estimateFromHistory({ ...input, history, annualKwh: 3000 })?.method).toBe('annual_consumption_profile')
})
