import { beforeEach, expect, it, vi } from 'vitest'
import { e66BillingReads } from '@/lib/billing/e66BillingReads'

const select = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: select }))

const first = { id: 'm1', normalizedId: 'n1', point: 'point', periodStart: '2026-11-18T23:00:00Z', periodEnd: '2026-11-18T23:15:00Z' }
const last = { ...first, id: 'm2', normalizedId: 'n2', periodStart: first.periodEnd, periodEnd: '2026-11-18T23:30:00Z' }
const supply = {
  status: 'active', company_id: 'company', metering_point_id: first.point, customer_id: 'customer', contract_id: 'agreement',
  market_start_at: first.periodStart, market_end_at: last.periodEnd, start_date: '2026-11-19', end_date: '2026-11-19',
}
const current = [last, first].map(m => ({ id: m.normalizedId, source_metering_value_id: m.id }))
function query(data: unknown[], count = data.length) {
  return { data, count, eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis() }
}
const read = (next: ReturnType<typeof e66BillingReads>, m = first) => next('company', m.id, m.point, m.periodStart, m.periodEnd)

beforeEach(() => { select.mockReset() })

it('delar bara samma grupps läsningar och bevarar varje värdes id', async () => {
  const values = query(current), periods = query([supply]), contracts = query([{ id: supply.contract_id }])
  select.mockReturnValueOnce(values).mockReturnValueOnce(periods).mockReturnValueOnce(contracts)
  const next = e66BillingReads('company', [first, last])
  expect(await Promise.all([read(next), read(next, last)])).toMatchObject([{ normalizedId: 'n1' }, { normalizedId: 'n2' }])
  expect(select.mock.calls.map(([company, table]) => [company, table])).toEqual([
    ['company', 'normalized_metering_values'], ['company', 'customer_supply_periods'], ['company', 'customer_contracts'],
  ])
  expect(values.eq).toHaveBeenCalledWith('revision_status', 'current')
  expect(periods.eq).toHaveBeenCalledWith('metering_point_id', first.point)
  expect(contracts.eq.mock.calls).toEqual([['id', 'agreement'], ['customer_id', 'customer'], ['metering_point_id', first.point]])
  expect(await next('other', first.id, first.point, first.periodStart, first.periodEnd)).toBeUndefined()
  expect(await read(next, { ...first, point: 'other' })).toBeUndefined()
})

it.each([
  { market_start_at: '2026-11-18T23:00:00.000001Z' },
  { market_end_at: '2026-11-18T23:29:59.999999Z' },
  { status: 'ending', source_end_message_id: null },
  { end_date: '2026-11-18' },
  { company_id: 'other' },
])('väljer ordinarie läsning om perioden inte täcker gruppen %o', async change => {
  select.mockReturnValueOnce(query(current)).mockReturnValueOnce(query([{ ...supply, ...change }]))
  expect(await read(e66BillingReads('company', [first, last]))).toBeUndefined()
  expect(select).toHaveBeenCalledTimes(2)
})

it('delar ingen läsning vid dubbla, ändrade eller utelämnade revisioner eller konkurrerande perioder', async () => {
  for (const rows of [query(current, 3), query([current[0], current[0]]), query([current[0], { ...current[1], id: 'new' }])]) {
    select.mockReturnValueOnce(rows)
    expect(await read(e66BillingReads('company', [first, last]))).toBeUndefined()
  }
  select.mockReturnValueOnce(query(current)).mockReturnValueOnce(query([supply], 2))
  expect(await read(e66BillingReads('company', [first, last]))).toBeUndefined()
})
