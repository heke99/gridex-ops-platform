// r4456: NY.59, PB.04
// A blocked reason applies to every value of the period. One quarter-hour series
// must give one open case per metering point and supply period, not one per value.
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ items: [] as Row[], periods: [] as Row[], code: 'contract_missing' }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/billing/sourceBasis', () => ({ loadQualifiedBillingValues: async (_company: string, ids: string[]) => new Map(ids.map(id => [id, { id, source_message_id: 'msg-1' }])) }))
vi.mock('@/lib/billing/billingGate', () => ({ evaluateBillingGate: () => ({ status: 'blocked', eligible: false, reasons: [{ code: io.code, message: 'x' }], snapshot: {} }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async () => ({ data: null, error: null }),
  from: (table: string) => {
    let wanted: Row = {}
    const query: Row = {}
    for (const method of ['select', 'eq', 'in', 'lte', 'or', 'order', 'limit']) query[method] = () => query
    query.contains = (_column: string, value: Row) => { wanted = value; return query }
    query.insert = async (row: Row) => { io.items.push(row); return { error: null } }
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null, data:
      table === 'normalized_metering_values' ? [{ id: 'nv' }]
        : table === 'customer_supply_periods' ? io.periods
          : table === 'ediel_unresolved_items' ? io.items.filter(item => Object.entries(wanted).every(([key, value]) => JSON.stringify((item.extracted_identifiers as Row)[key]) === JSON.stringify(value))) : [] }).then(resolve)
    return query
  },
} }))
import { updateMeterValueBillingReadiness } from '@/lib/billing/meterValueBillingMatcher'

const quarters = async (point: string, hour = '2026-09-02T10') => {
  for (const [index, minute] of ['00', '15', '30', '45'].entries()) await updateMeterValueBillingReadiness({ sourceMessageId: 'msg-1',
    meterValue: { id: `${point}-${index}`, company_id: 'co-1', metering_point_id: point, period_start: `${hour}:${minute}:00Z`, period_end: `${hour}:${minute}:59Z` } as never })
}
beforeEach(() => { io.items = []; io.periods = [{ id: 'sp-1', customer_id: 'cu-1' }]; io.code = 'contract_missing' })

it('opens one case per point and supply period', async () => {
  await quarters('mp-1')
  await quarters('mp-1')
  expect(io.items.map(item => item.extracted_identifiers)).toEqual([{ meteringPointId: 'mp-1', supplyPeriodIds: ['sp-1'], reasonCodes: ['contract_missing'] }])
  await quarters('mp-2')
  io.periods = [{ id: 'sp-2', customer_id: 'cu-1' }]
  await quarters('mp-1')
  expect(io.items).toHaveLength(3)
})

it('opens one case per point and month when no supply period matches', async () => {
  io.periods = []
  await quarters('mp-1')
  await quarters('mp-1', '2026-10-02T10')
  expect(io.items.map(item => (item.extracted_identifiers as Row).periodMonth)).toEqual(['2026-09', '2026-10'])
})

it('keeps one case per value when the value itself lacks a qualified source', async () => {
  io.code = 'source_basis_unqualified'
  await quarters('mp-1')
  expect(io.items).toHaveLength(4)
})
