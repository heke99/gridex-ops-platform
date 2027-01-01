import { beforeEach, expect, it, vi } from 'vitest'
import { groupedMeteringCheck } from '@/lib/metering/validation'

const read = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  const filters: Record<string, unknown> = {}
  return {
    select() { return this },
    eq(name: string, value: string) { filters[name] = value; return this },
    in(name: string, values: string[]) { filters[name] = values; return this },
    lt(name: string, value: string) { filters[name] = value; return this },
    gt(name: string, value: string) { filters[name] = value; return this },
    limit() { return this },
    order() { return this },
    then(resolve: (result: unknown) => void) { resolve(read(table, filters)) },
  }
} } }))

function scope(meteringPointId: string, companyId = 'one', billingMonth = '2026-11') {
  return { companyId, billingMonth, meteringPoints: [{ meteringPointId, expectedCustomerId: 'current' }] }
}

beforeEach(() => {
  read.mockReset().mockReturnValue({ data: [], error: null })
})

it('shares an empty window only between the requested points, tenant, month and run', async () => {
  const check = groupedMeteringCheck(['a', 'b'])
  for (const point of ['a', 'b']) {
    expect((await check(scope(point))).issues).toMatchObject([{ meteringPointId: point, code: 'metering_values_missing' }])
  }
  expect(read).toHaveBeenCalledTimes(1)
  expect(read).toHaveBeenCalledWith('normalized_metering_values_readable_v1', {
    company_id: 'one', metering_point_id: ['a', 'b'], revision_status: 'current',
    period_start: '2026-11-30T23:00:00.000Z', period_end: '2026-10-31T23:00:00.000Z',
  })
  await check(scope('c'))
  await check(scope('b', 'two'))
  await check(scope('b', 'one', '2026-12'))
  await groupedMeteringCheck(['a', 'b'])(scope('a'))
  expect(read).toHaveBeenCalledTimes(5)
})

it('keeps individual scope checks and pagination when the group has a value', async () => {
  const check = groupedMeteringCheck(['a', 'b'])
  read.mockReturnValueOnce({ data: [{ id: 'value' }] })
    .mockReturnValueOnce({ data: [{
      id: 'value', metering_point_id: 'a', customer_id: 'former', period_start: '2026-11-01T00:00Z',
      period_end: '2026-11-01T01:00Z', quantity_kwh: 1,
    }] })
  expect((await check(scope('a'))).issues).toMatchObject([{ code: 'unsafe_metering_scope' }])
  expect((await check(scope('b'))).issues).toMatchObject([{ code: 'metering_values_missing' }])
  expect(read.mock.calls.map(([, filters]) => filters.metering_point_id)).toEqual([['a','b'], ['a'], ['a'], ['b']])
  expect(read.mock.calls[2][1].id).toBe('value')
})

it('never treats a failed group read as proof of missing values', async () => {
  const check = groupedMeteringCheck(['a', 'b'])
  read.mockReturnValueOnce({ data: null, error: { code: '42501' } })
  await expect(check(scope('a'))).rejects.toMatchObject({ code: '42501' })
  await check(scope('b'))
  expect(read).toHaveBeenCalledTimes(2)
})
