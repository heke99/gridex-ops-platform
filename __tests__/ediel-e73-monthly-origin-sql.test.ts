import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

const db = new PGlite()
const company = '10000000-0000-4000-8000-000000000001'
const point = '10000000-0000-4000-8000-000000000002'
const other = '10000000-0000-4000-8000-000000000003'
const migration = readFileSync('supabase/migrations/20261220000100_ediel_e73_monthly_origin.sql', 'utf8')
const table = readFileSync('supabase/schema.sql', 'utf8').match(/CREATE TABLE public\.grid_owner_data_requests \([\s\S]*?\n\);/)?.[0]
function request(month: string, origin = 'metering_market_data_autopilot_v1') {
  const { start, end, timeZone } = stockholmMonthBounds(month)
  return {
    company_id: company, metering_point_id: point, request_scope: 'meter_values',
    customer_id: other, automation_origin: origin, automation_key: `meter-values:${company}:${point}:${month}`,
    requested_period_start: start, requested_period_end: end,
    request_payload: { billing_month: month, time_zone: timeZone, requested_period_start: start, requested_period_end: end,
      ...(origin === 'staff_bulk_metering_v1' ? { ediel_environment: 'test' } : {}) },
  }
}

async function insert(row: Record<string, unknown>) {
  const columns = Object.keys(row).join(', ')
  return db.query(`insert into public.grid_owner_data_requests (${columns})
    select ${columns} from jsonb_populate_record(null::public.grid_owner_data_requests, $1) returning id`, [JSON.stringify(row)])
}

beforeAll(async () => {
  if (!table) throw new Error('grid_owner_data_requests definition missing')
  await db.exec(table)
  // The generated snapshot may already carry the check. Recreate the
  // pre-migration table inside this disposable PGlite instance.
  await db.exec('ALTER TABLE public.grid_owner_data_requests DROP CONSTRAINT IF EXISTS grid_owner_monthly_source_check')
  await db.exec("SET TIME ZONE 'America/New_York'")
  await insert(request('2026-07'))
  await db.exec(migration)
}, 30_000)
afterAll(async () => { await db.close() })

it.each(['metering_market_data_autopilot_v1', 'staff_bulk_metering_v1'])('accepts Stockholm months from %s', async origin => {
  for (const month of ['2000-01', '2026-03', '2026-07', '2026-10', '2028-02', '2200-12']) {
    expect((await insert(request(month, origin))).rows).toHaveLength(1)
  }
})

it('preserves ordinary and calendar requests', async () => {
  for (const key of [null, 'customer_document_e73_calendar_v1:doc', 'batch2c:meter-values:point']) {
    expect((await insert({ company_id: company, customer_id: other, automation_key: key })).rows).toHaveLength(1)
  }
})

const july = request('2026-07')
it.each([
  { company_id: other }, { metering_point_id: other }, { metering_point_id: null },
  { request_scope: 'customer_masterdata' }, { automation_key: null }, { automation_key: 'meter-values:bad' },
  { automation_origin: null }, { automation_origin: 'manual' }, { automation_origin: 'customer_document_e73_calendar_v1' },
  { requested_period_start: null }, { requested_period_end: null }, { requested_period_start: '2026-07-01' },
  { requested_period_end: '2026-07-30' }, { request_payload: {} },
  ...[{ time_zone: 'UTC' }, { billing_month: '2026-08' }, { requested_period_start: null },
    { requested_period_start: '2026-06-30T23:00:00.000Z' }, { requested_period_end: '2026-07-31T23:00:00.000Z' }]
    .map(change => ({ request_payload: { ...july.request_payload, ...change } })),
])('rejects inconsistent monthly source %#', async change => {
  await expect(insert({ ...july, ...change })).rejects.toMatchObject({ code: '23514', constraint: 'grid_owner_monthly_source_check' })
})

it('checks edits without blocking status updates', async () => {
  await db.exec("update public.grid_owner_data_requests set status = 'sent' where automation_key like 'meter-values:%'")
  await expect(db.exec("update public.grid_owner_data_requests set automation_origin = null where automation_key like 'meter-values:%'"))
    .rejects.toMatchObject({ code: '23514', constraint: 'grid_owner_monthly_source_check' })
})
