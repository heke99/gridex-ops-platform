import { beforeEach, expect, it, vi } from 'vitest'
import { memoryClient, memoryDatabase, type MemoryDatabase } from './fixtures/postgrest-memory'
import { runProductionConsistencyChecks } from '@/lib/ops/reconciliation'

const io = vi.hoisted(() => ({ db: null as unknown as MemoryDatabase }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: (table: string) => memoryClient(io.db).from(table) },
}))
beforeEach(() => { io.db = memoryDatabase() })

const segment = (id: string, start: string | null, end: string | null, fields: Record<string, unknown> = {}) => ({
  id, created_at: id, status: 'validated', company_id: 'our', contract_id: 'contract', metering_point_id: 'point', energy_direction: 'consumption',
  billing_period_start: start, billing_period_end: end, underlay_year: 2026, underlay_month: 10, ...fields,
})
const read = async (companyId: string | null = 'our') =>
  (await runProductionConsistencyChecks({ companyId })).checks.find(check => check.key === 'duplicate_billing_per_contract_period')
const start = '2026-10-01', mid = '2026-10-12', end = '2026-11-01'

it('larmar inte för angränsande intervall, skilda mätpunkter, riktningar eller bolag', async () => {
  io.db.tables.billing_underlays = [
    segment('a', start, mid), segment('b', mid, end), segment('c', start, end, { energy_direction: 'production' }),
    segment('d', start, end, { metering_point_id: 'second' }), segment('e', start, end, { company_id: 'other' }),
  ]
  expect(await read(null)).toMatchObject({ count: 0, sampleIds: [] })
})

it('larmar för överlappande datum på samma mätpunkt även med olika avtal och bokföringsmånader', async () => {
  io.db.tables.billing_underlays = [
    segment('a', '2026-09-10', mid, { underlay_month: 9 }), segment('b', start, end, { contract_id: 'second' }),
    segment('c', start, mid, { company_id: 'other' }), segment('d', start, end, { company_id: 'other' }),
  ]
  expect(await read()).toMatchObject({ count: 1, sampleIds: ['a'] })
  expect(await read(null)).toMatchObject({ count: 2 })
})

it('använder hela månaden för äldre underlag utan period och räknar varje berörd mätpunkt och riktning en gång', async () => {
  io.db.tables.billing_underlays = [
    segment('a', null, null), segment('b', start, mid), segment('c', mid, end),
    segment('d', end, '2026-12-01', { underlay_month: 11 }),
  ]
  expect(await read()).toMatchObject({ count: 1, sampleIds: ['a'] })
})

it('undantar ersatta underlag, tomma perioder, spärrade källrader och avsiktlig omdebitering', async () => {
  io.db.tables.billing_underlays = [
    segment('a', start, end), segment('b', start, end, { status: 'failed' }), segment('c', mid, mid),
    segment('d', start, end, { billing_block_reason: 'mixed_e66_multisource_pricing_unqualified' }),
    segment('e', start, end, { source_system: 'consumption_estimate_reconciliation', 'payload->reconciliation_of': 'a' }),
  ]
  expect(await read()).toMatchObject({ count: 0, sampleIds: [] })
})

it('utelämnar omdebitering även med JSON-null men larmar om nyckeln saknas', async () => {
  const source_system = 'consumption_estimate_reconciliation'
  // -> ger JSON-värdet null för en befintlig nyckel. SQL NULL är förbehållet en saknad nyckel.
  io.db.tables.billing_underlays = [
    segment('a', start, end), segment('b', start, end, { source_system, 'payload->reconciliation_of': 'null' }),
  ]
  expect(await read()).toMatchObject({ count: 0 })
  io.db.tables.billing_underlays.push(segment('c', start, end, { source_system }))
  expect(await read()).toMatchObject({ count: 1 })
})
