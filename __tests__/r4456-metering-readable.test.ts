// r4456: NY.42. Den vanliga läsvägen får aldrig falla tillbaka på arkiverade rader.
import { expect, it, vi } from 'vitest'
import { CUSTOMER_OWNED_TABLES } from '@/lib/customers/protectedCustomerTables'

import { createFakeSupabase } from './helpers/supabaseMock'
import { loadTestCenterTrace } from '@/lib/ediel/testing/testCenterTraceReadModel'

vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: async () => ({
  id: 'm', environment: 'test', company_id: 'A', customer_id: '1', metering_point_id: 'p',
}) }))
vi.mock('server-only', () => ({}))
const source = vi.hoisted(() => ({ from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: source }))
import { listAllMeteringValues, listMeteringValuesByCustomerId } from '@/lib/cis/db-data'

it('avgränsar kundkort och mätvärdeslista till läsbara rader i valt bolag', async () => {
  source.from.mockReset().mockImplementation(createFakeSupabase({ tables: {
    metering_values: [{ id:'locked', company_id:'A', customer_id:'1', source_request_id:null }],
    metering_values_list_readable_v1: [
      { id:'supplier', company_id:'A', customer_id:'1', source_request_id:null, read_at:'2026-03-02' },
      { id:'another', company_id:'A', customer_id:'2', source_request_id:null, read_at:'2026-03-01' },
      { id:'outside', company_id:'B', customer_id:'1', source_request_id:null, read_at:'2026-03-01' },
    ],
  } }).client.from)
  expect((await listAllMeteringValues({companyId:'A'})).map(row => row.id)).toEqual(['supplier','another'])
  expect((await listMeteringValuesByCustomerId('1',{companyId:'A'})).map(row => row.id)).toEqual(['supplier'])
  expect(await listAllMeteringValues()).toEqual([])
  expect(await listMeteringValuesByCustomerId('1')).toEqual([])
  expect(source.from).toHaveBeenCalledTimes(2)
})

it.each(['metering_values_list_readable_v1','metering_values_readable_v1','normalized_metering_values_readable_v1','meter_reading_values_readable_v1'])(
  'tillämpar kundskydd på %s', table => expect(CUSTOMER_OWNED_TABLES.has(table)).toBe(true),
)

it('testspårning hämtar bara läsbara mätvärden för meddelandets bolag och mätpunkt', async () => {
  const reading = {
    company_id:'A', customer_id:'1', metering_point_id:'p', period_start:'2026-03-02', period_end:'2026-03-03',
  }
  source.from.mockReset().mockImplementation(createFakeSupabase({ tables: {
    normalized_metering_values: [{ ...reading, id:'locked' }],
    normalized_metering_values_readable_v1: [
      { ...reading, id:'supplier' }, { ...reading, id:'outside', company_id:'B' }, { ...reading, id:'other', metering_point_id:'q' },
    ],
    billing_underlays: [],
  } }).client.from)
  const trace = await loadTestCenterTrace({ edielMessageId:'m', billingMonth:'2026-03' })
  expect(trace.metering.rows.map(row => row.id)).toEqual(['supplier'])
})
