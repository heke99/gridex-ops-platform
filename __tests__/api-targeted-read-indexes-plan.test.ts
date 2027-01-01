// API-119, API-129, API-135, API-166 (finding IDs, not masterplan register IDs)
// Migration 20261201180000_api_targeted_read_indexes.sql applied in PGlite on the canonical tables
// with their existing indexes and representative row counts; the planner must switch each measured
// query shape to the new index and return the same rows.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { explain, functionDdl, nestedPlans, readMigration, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'

const migration = readMigration('20261201180000_api_targeted_read_indexes.sql')
const NEW_INDEXES: Record<string, string> = {
  'gridex_ediel_retention.record_tombstones': 'record_tombstones_company_customer_created_idx',
  'public.customer_cases': 'customer_cases_support_page_idx',
  'public.webhook_deliveries': 'webhook_deliveries_processing_locked_idx',
  'public.event_outbox': 'event_outbox_webhook_fanout_processing_locked_idx',
  'public.integration_api_requests': 'integration_api_requests_created_idx',
  'public.normalized_metering_values': 'normalized_metering_values_portal_facility_keyset_idx',
  'public.metering_values': 'metering_values_portal_consumption_idx',
}

const COMPANY = '10000000-0000-4000-8000-000000000001'
const OTHER_COMPANY = '10000000-0000-4000-8000-000000000002'
const NOW = '2026-12-02T12:00:00Z'
const customerId = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`

let db: PGlite
// NY.42 added these two indexes after API-166. Check both the original
// migration transition and the current planner with the full set of indexes.
const laterMeteringIndexes = ['metering_values_customer_read_at_idx', 'metering_values_company_read_at_id_idx']
const before: Record<string, string> = {}
const beforeRows: Record<string, unknown> = {}

// Query shapes, copied from the callers.
// API-119 lib/staff-api/cases.ts listStaffCases (first page, limit 50 + 1) as PostgREST issues it.
const staffCasePage = `select id,company_id,customer_id,status,priority,title,description,reason_category,assigned_to,source,metadata,created_at,updated_at,resolved_at,closed_at
  from public.customer_cases
  where company_id = '${COMPANY}' and (metadata ->> 'support_case') = 'true' and case_type = 'other'
    and source like 'tenant\\_support\\_%' and billing_blocked = false and billing_manual_review = false
    and cancellation_required = false
  order by created_at desc, id desc limit 51`
// API-129 lib/integrations/webhooks.ts recoverStaleDeliveries / lib/events/domainEvents.ts recoverStaleWebhookFanoutJobs.
const staleBefore = `'${NOW}'::timestamptz - interval '15 minutes'`
const deliveryRecovery = `update public.webhook_deliveries set status = 'delivery_uncertain', locked_at = null, locked_by = null
  where status = 'processing' and locked_at < ${staleBefore}`
const fanoutRecovery = `update public.event_outbox set status = 'failed', locked_at = null, locked_by = null
  where destination_type = 'webhook' and destination_key = 'webhook_fanout_v1' and status = 'processing' and locked_at < ${staleBefore}`
// API-135 app/admin/platform/api-clients/page.tsx (latest 30 requests) and the retention sweep's time predicate.
const latestRequests = `select id,company_id,api_client_id,method,route,status_code,duration_ms,error_code,created_at
  from public.integration_api_requests order by created_at desc limit 30`
const retentionCount = `select count(*) from public.integration_api_requests where created_at < '${NOW}'::timestamptz - (90 * interval '1 day')`
// API-166 lib/customer-portal/db.ts -> gridex_portal_monthly_consumption_v1 for one customer.
const monthly = `select * from public.gridex_portal_monthly_consumption_v1('${COMPANY}', array['${customerId(120)}']::uuid[], '2026-01-01', '2026-02-28')`

async function seed() {
  await db.query(`insert into public.customer_cases (company_id, customer_id, case_type, title, source, metadata, created_at)
    select $1::uuid, gen_random_uuid(), case when g % 2 = 0 then 'other' else 'withdrawal' end, 'Case ' || g,
           case when g % 2 = 0 then 'tenant_support_portal' else 'ops' end,
           case when g % 2 = 0 then jsonb_build_object('support_case', 'true', 'support_public_reference', 'support_case_' || g) else '{}'::jsonb end,
           $2::timestamptz - g * interval '1 minute'
    from generate_series(1, 60000) g`, [COMPANY, NOW])

  for (const table of ['webhook_deliveries', 'event_outbox'] as const) {
    const columns = table === 'webhook_deliveries'
      ? `company_id, webhook_subscription_id, domain_event_id, event_type, idempotency_key, status, locked_at`
      : `company_id, domain_event_id, destination_type, destination_key, status, locked_at`
    const values = table === 'webhook_deliveries'
      ? `$1::uuid, gen_random_uuid(), gen_random_uuid(), 'customer.updated', 'k' || g`
      : `$1::uuid, gen_random_uuid(), 'webhook', case when g % 10 = 0 then null else 'webhook_fanout_v1' end`
    // 60 000 rows, 10 000 processing of which 3 hold locks older than 15 minutes.
    await db.query(`insert into public.${table} (${columns})
      select ${values},
             case when g <= 10000 then 'processing' when g % 3 = 0 then 'failed' else 'sent' end,
             case when g <= 3 then $2::timestamptz - interval '2 hours'
                  when g <= 10000 then $2::timestamptz - (g % 600) * interval '1 second'
                  else null end
      from generate_series(1, 60000) g`, [COMPANY, NOW])
  }
  await db.exec(`update public.event_outbox set destination_key = 'webhook_fanout_v1' where status = 'processing'`)

  await db.query(`insert into public.integration_api_requests (company_id, api_client_id, method, route, status_code, duration_ms, created_at)
    select case when g % 2 = 0 then $1::uuid else $2::uuid end, gen_random_uuid(), 'GET', '/api/partner/v1/customer', 200, 12,
           $3::timestamptz - g * interval '3 minutes'
    from generate_series(1, 60000) g`, [COMPANY, OTHER_COMPANY, NOW])

  await db.query(`insert into public.customers (id, company_id, customer_reference)
    select ('20000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, $1::uuid, 'customer_fixture_' || g
    from generate_series(1, 120) g`, [COMPANY])
  // 120 customers x one metering point x 500 hourly values = 60 000 rows; one customer is requested.
  // read_at som normalizeMeteringValues sätter den: periodens slut.
  await db.query(`insert into public.metering_values (company_id, customer_id, metering_point_id, period_start, period_end, read_at, value_kwh, "timestamp")
    select $1::uuid, ('20000000-0000-4000-8000-' || lpad(c::text, 12, '0'))::uuid,
           ('30000000-0000-4000-8000-' || lpad(c::text, 12, '0'))::uuid,
           '2026-01-31T00:00:00Z'::timestamptz + h * interval '1 hour',
           '2026-01-31T00:00:00Z'::timestamptz + (h + 1) * interval '1 hour',
           '2026-01-31T00:00:00Z'::timestamptz + (h + 1) * interval '1 hour', 1.25,
           '2026-01-31T00:00:00Z'::timestamptz + h * interval '1 hour'
    from generate_series(1, 120) c, generate_series(0, 499) h`, [COMPANY])
  await db.exec('analyze')
}

beforeAll(async () => {
  const { PGlite } = await import('@electric-sql/pglite')
  const { auto_explain } = await import('@electric-sql/pglite/contrib/auto_explain')
  db = new PGlite({ extensions: { auto_explain } })
  // As in production (20261001000500): the retention schema and table belong to a NOLOGIN owner
  // that the migration role may SET.
  await db.exec(`create role gridex_ediel_retention_owner nologin;
    create schema gridex_ediel_retention authorization gridex_ediel_retention_owner`)
  for (const fn of ['public.gridex_new_public_resource_reference', 'public.gridex_normalize_email', 'public.gridex_normalize_org_number',
    'public.gridex_normalize_personal_number', 'public.gridex_normalize_phone']) await db.exec(functionDdl(fn))
  await db.exec(tableDdl('public.customers'))
  for (const [table, index] of Object.entries(NEW_INDEXES)) {
    await db.exec(tableDdl(table))
    const exclude = table === 'public.metering_values' ? [index, ...laterMeteringIndexes] : [index]
    for (const ddl of tableIndexes(table, exclude)) await db.exec(ddl)
  }
  // The function that migration 20261201180000 was written for. The current one
  // (including 20270120680501) is loaded and checked on its own in the last test.
  await db.exec(readMigration('20261009130000_portal_monthly_consumption_summary.sql').match(/create or replace function public\.gridex_portal_monthly_consumption_v1\([\s\S]*?\n\$\$;/i)![0])
  await db.exec('alter table gridex_ediel_retention.record_tombstones owner to gridex_ediel_retention_owner')
  await seed()

  before.staffCasePage = await explain(db, staffCasePage)
  beforeRows.staffCasePage = (await db.query(staffCasePage)).rows.map((row) => (row as { id: string }).id)
  before.deliveryRecovery = await explain(db, deliveryRecovery, [], 'costs off')
  before.fanoutRecovery = await explain(db, fanoutRecovery, [], 'costs off')
  before.latestRequests = await explain(db, latestRequests)
  beforeRows.latestRequests = (await db.query(latestRequests)).rows
  before.retentionCount = await explain(db, retentionCount)
  beforeRows.retentionCount = (await db.query(retentionCount)).rows
  const monthlyBefore = await nestedPlans(db, monthly)
  before.monthly = monthlyBefore.plans.join('\n')
  beforeRows.monthly = monthlyBefore.rows

  await db.exec(`begin;\n${migration}\ncommit;`)
  await db.exec('analyze')
}, 240_000)

afterAll(async () => { await db?.close() })

describe('API targeted read indexes (20261201180000)', () => {
  it('API-119: the Staff support case page reads 51 index entries instead of sorting the support set', async () => {
    expect(before.staffCasePage).not.toContain('customer_cases_support_page_idx')
    expect(before.staffCasePage).toMatch(/Sort|Rows Removed by Filter: \d{4,}/)
    const after = await explain(db, staffCasePage)
    expect(after).toMatch(/Index Scan using customer_cases_support_page_idx on customer_cases/)
    expect(after).not.toMatch(/Sort Key/)
    expect(after).toMatch(/Limit \(actual rows=51 /)
    expect((await db.query(staffCasePage)).rows.map((row) => (row as { id: string }).id)).toEqual(beforeRows.staffCasePage)
  })

  it('API-129: stale webhook delivery and fan-out lock recovery probe the partial locked_at indexes', async () => {
    expect(before.deliveryRecovery).not.toContain('webhook_deliveries_processing_locked_idx')
    expect(before.fanoutRecovery).not.toContain('event_outbox_webhook_fanout_processing_locked_idx')
    expect(await explain(db, deliveryRecovery, [], 'costs off')).toMatch(/(Index|Bitmap Index) Scan (using|on) webhook_deliveries_processing_locked_idx/)
    expect(await explain(db, fanoutRecovery, [], 'costs off')).toMatch(/(Index|Bitmap Index) Scan (using|on) event_outbox_webhook_fanout_processing_locked_idx/)
    await db.exec('begin')
    try {
      expect((await db.query(deliveryRecovery)).affectedRows).toBe(3)
      expect((await db.query(fanoutRecovery)).affectedRows).toBe(3)
    } finally {
      await db.exec('rollback')
    }
  })

  it('API-135: the latest 30 requests and the retention predicate use the created_at index', async () => {
    expect(before.latestRequests).not.toContain('integration_api_requests_created_idx')
    expect(before.latestRequests).toMatch(/Seq Scan on integration_api_requests/)
    const after = await explain(db, latestRequests)
    expect(after).toMatch(/Index Scan using integration_api_requests_created_idx on integration_api_requests/)
    expect(after).not.toMatch(/Seq Scan|Sort Key/)
    expect((await db.query(latestRequests)).rows).toEqual(beforeRows.latestRequests)

    expect(before.retentionCount).not.toContain('integration_api_requests_created_idx')
    expect(await explain(db, retentionCount)).toMatch(/Index (Only )?Scan using integration_api_requests_created_idx/)
    expect((await db.query(retentionCount)).rows).toEqual(beforeRows.retentionCount)
  })

  it('API-166: monthly consumption for a customer subset reads the customer index, not the whole tenant period', async () => {
    expect(before.monthly).toMatch(/from public\.metering_values mv/i)
    expect(before.monthly).not.toContain('metering_values_portal_consumption_idx')
    expect(before.monthly).toMatch(/Rows Removed by Filter: 59500/)
    const after = await nestedPlans(db, monthly)
    const plan = after.plans.join('\n')
    expect(plan).toMatch(/Index (Only )?Scan using metering_values_portal_consumption_idx on metering_values/)
    expect(plan).not.toMatch(/Rows Removed by Filter: \d{3,}/)
    expect(after.rows).toEqual(beforeRows.monthly)
    expect(after.rows.map((row) => (row as { month_key: string }).month_key)).toEqual(['2026-02', '2026-01'])

    const indexes = tableIndexes('public.metering_values')
    for (const name of laterMeteringIndexes) {
      const ddl = indexes.find(statement => statement.startsWith(`CREATE INDEX ${name} `))
      if (!ddl) throw new Error(`Missing NY.42 index ${name}`)
      await db.exec(ddl)
    }
    await db.exec('analyze public.metering_values')
    const current = await nestedPlans(db, monthly)
    const currentPlan = current.plans.join('\n')
    expect(currentPlan).toMatch(/Index (Only )?Scan using metering_values_(customer_read_at|portal_consumption)_idx on metering_values mv .*actual rows=500 loops=1/)
    expect(currentPlan).toMatch(/Index Cond: .*company_id = .*customer_id = ANY/)
    expect(currentPlan).not.toMatch(/Rows Removed by Filter: \d{3,}/)
    expect(current.rows).toEqual(beforeRows.monthly)
  })

  it('API-166: the current supply-bound consumption also reads only the requested customer', async () => {
    // Sedan 680501 läser portalen även månadsgränserna från sparade fakturaunderlag.
    await db.exec(`create schema gridex_private; create schema gridex_underlay_generation; set check_function_bodies = off;
      ${functionDdl('public.gridex_normalize_metering_point_id')}
      ${functionDdl('public.gridex_normalize_facility_id')}`)
    for (const table of ['public.customer_sites', 'public.metering_points', 'public.customer_supply_periods',
      'public.grid_owner_data_requests', 'public.billing_underlays']) {
      await db.exec(tableDdl(table))
      for (const ddl of tableIndexes(table)) await db.exec(ddl)
    }
    for (const fn of ['gridex_underlay_generation.month_edges_v1', 'public.gridex_portal_verified_supply_ends_v1', 'public.gridex_read_billing_civil_month_authority_v1',
      'gridex_private.portal_consumption_supply_windows_v1', 'gridex_private.portal_monthly_consumption_v2']) await db.exec(functionDdl(fn))
    await db.exec(`${functionDdl('public.gridex_portal_monthly_consumption_v1').replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')}
      set check_function_bodies = on`)
    // One confirmed, open-ended supply for each of the 120 customers.
    const id = (prefix: string) => `('${prefix}0000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid`
    await db.exec(`insert into public.customer_sites (id, company_id, customer_id)
        select ${id('4')}, '${COMPANY}', ${id('2')} from generate_series(1, 120) g;
      insert into public.metering_points (id, company_id, customer_id, site_id, customer_site_id, metering_point_id)
        select ${id('3')}, '${COMPANY}', ${id('2')}, ${id('4')}, ${id('4')}, 'point-' || g from generate_series(1, 120) g;
      insert into public.customer_supply_periods (company_id, customer_id, metering_point_id, start_date, actual_start_date, market_start_at)
        select '${COMPANY}', ${id('2')}, ${id('3')}, '2026-01-01', '2026-01-01', '2025-12-31T23:00:00Z' from generate_series(1, 120) g;
      analyze`)
    const current = await nestedPlans(db, monthly)
    // Customer 120 is last in the index: without its own customer in the index
    // condition the reader walks all 60 000 values of the company to reach it.
    const scans = [...current.plans.join('\n').matchAll(/Index (?:Only )?Scan using (\S+) on metering_values mv .*actual rows=(\d+) loops=1\)\n\s*Index Cond: (.*)/g)]
    expect(scans).toHaveLength(1)
    expect(scans[0][1]).toMatch(/^metering_values_(customer_read_at|portal_consumption)_idx$/)
    expect(Number(scans[0][2])).toBeLessThanOrEqual(1000) // 500 values, two months
    expect(scans[0][3]).toMatch(/company_id = .*customer_id = ANY/)
    expect(current.plans.join('\n')).not.toMatch(/(?:Seq|Bitmap Heap) Scan on metering_values/)
    expect(current.plans.join('\n')).not.toMatch(/Rows Removed by Filter: \d{3,}/)
    expect(current.rows).toEqual(beforeRows.monthly)
  })
})
