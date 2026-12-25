// r4456: 15.1
import { expect, it, vi } from 'vitest'
import { evaluateMeteringCompletenessForMonth } from '@/lib/metering/validation'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

const io = vi.hoisted(() => ({ read: vi.fn<typeof fetch>() }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://unit.invalid', 'unit-key', {
    auth: { autoRefreshToken: false, persistSession: false }, global: { fetch: io.read },
  }) }
})

const billingMonth = '2026-11'
const { start, end } = stockholmMonthBounds(billingMonth)
const origin = Date.parse(start)
const id = (n: number) => '87100000-0000-4000-8000-' + String(n).padStart(12, '0')

function setup(company: number) {
  const companyId = id(company)
  const meteringPoints = Array.from({ length: 10 }, (_, n) => ({
    meteringPointId: id(company*100+n),
    requiredResolution: n%2 ? 'quarter_hour' as const : 'hour' as const,
    billingScope: { customerId: id(company*200+n), supplyPeriodId:id(company*300+n), underlayId:id(company*400+n), direction:'consumption' },
    expectedKwh: 720,
  }))
  const rows = meteringPoints.flatMap(({meteringPointId, billingScope}, n) => {
    const step = n%2 ? 900000 : 3600000
    return Array.from({length: (Date.parse(end)-origin)/step}, (_, i) => ({
      id: id(10000+i*10+n), metering_point_id: meteringPointId, customer_id:billingScope.customerId,
      supply_period_id:billingScope.supplyPeriodId, direction:'consumption', billing_status:'billable', billing_gate_status:'eligible',
      period_start:new Date(origin+i*step).toISOString(), period_end:new Date(origin+(i+1)*step).toISOString(),
      quantity_kwh: step/3600000, quality_status:'final',
    }))
  }).sort((a,b) => a.id.localeCompare(b.id))

  const examined: number[] = []
  io.read.mockImplementation(async input => {
    const url = new URL(String(input)), q = url.searchParams
    expect(url.pathname).toBe('/rest/v1/normalized_metering_values_readable_v1')
    expect(q.get('company_id')).toBe('eq.'+companyId)
    expect(q.get('revision_status')).toBe('eq.current')
    expect(q.get('order')).toBe('id.asc')
    const ids = q.get('metering_point_id')!.slice(4,-1).split(',')
    const after = q.get('id')?.slice(3) ?? ''
    const candidates = rows.filter(row => ids.includes(row.metering_point_id) && row.id > after)
    // A sort before LIMIT can test permission on every candidate, even on a short page.
    examined.push(candidates.length)
    return Response.json(candidates.slice(0, Math.min(Number(q.get('limit')), 713)))
  })
  return { run: () => evaluateMeteringCompletenessForMonth({ companyId, billingMonth, meteringPoints }), rows, examined, meteringPoints }
}

it.each([1,2,3])('bounds the candidate set without losing a page for company %i',async company => {
  const fixture = setup(company)
  expect(await fixture.run()).toMatchObject({ status:'complete', meteringPointCount:10, valueCount:18000, issues:[] })
  expect(Math.max(...fixture.examined)).toBeLessThanOrEqual(4*2880)
})

it('keeps a missing quarter in the last group bound to its own underlay', async () => {
  const { rows, run, meteringPoints } = setup(3)
  rows.pop()
  const result = await run()
  expect(result.issues).toContainEqual(expect.objectContaining({ code:'metering_gap',severity:'blocked',
    meteringPointId:meteringPoints[9].meteringPointId,underlayId:meteringPoints[9].billingScope.underlayId }))
})

it('rejects a later group failure instead of reporting a partial month', async () => {
  const { run, meteringPoints } = setup(1)
  const read = io.read.getMockImplementation()!
  io.read.mockImplementation(async (input, init) => {
    const ids = new URL(String(input)).searchParams.get('metering_point_id')!
    if (!ids.includes(meteringPoints[0].meteringPointId)) {
      return Response.json({ code:'42P01', message:'relation does not exist' }, {status:400})
    }
    return read(input,init)
  })
  await expect(run()).rejects.toMatchObject({code:'42P01'})
})
