// API-96 (finding IDs, not masterplan register IDs)
// The hourly support-message quota in gridex_add_customer_support_message_v1 must be served by
// customer_case_events_support_message_quota_idx (migration 20261201180200) instead of walking
// every event of the customer while the quota guard row is locked.
import { describe, expect, it } from 'vitest'
import { explain, functionBody, readMigration, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'

const TABLE = 'public.customer_case_events'
const INDEX = 'customer_case_events_support_message_quota_idx'
const migration = readMigration('20261201180200_customer_support_message_quota_index.sql')

/** The exact quota statement of the canonical function, with its plpgsql variables as parameters. */
function quotaStatement() {
  const body = functionBody('public.gridex_add_customer_support_message_v1')
  const statement = /select count\(\*\) into v_count from \([\s\S]*?\) recent;/.exec(body)?.[0]
  if (!statement) throw new Error('quota statement missing from the canonical function')
  return statement
    .replace(' into v_count', '')
    .replace(/;$/, '')
    .replaceAll('p_company_id', '$1')
    .replaceAll('p_customer_id', '$2')
    .replaceAll('v_now', '$3')
}

const COMPANY = '10000000-0000-4000-8000-000000000001'
const OTHER_COMPANY = '10000000-0000-4000-8000-000000000002'
const CUSTOMER = '20000000-0000-4000-8000-000000000001'
const NOW = '2026-12-02T12:00:00Z'

describe('API-96 support message quota index', () => {
  it('counts the same recent messages through the partial index in custom and generic plans', async () => {
    const { PGlite } = await import('@electric-sql/pglite')
    const db = new PGlite()
    try {
      await db.exec(tableDdl(TABLE))
      for (const ddl of tableIndexes(TABLE, [INDEX])) await db.exec(ddl)
      // A busy tenant: 30 000 older support messages and 20 000 other events for the customer,
      // 5 messages in the last hour, plus 20 000 events of other customers (15 000 of this tenant)
      // within the last hour.
      await db.query(`
        insert into public.customer_case_events (company_id, customer_case_id, customer_id, event_type, event_status, message, created_at)
        select $1::uuid, gen_random_uuid(), $2::uuid,
               case when g % 5 < 3 then 'support_customer_message' else 'status_changed' end, 'info', 'm' || g,
               $3::timestamptz - interval '2 hours' - g * interval '1 minute'
        from generate_series(1, 50000) g`, [COMPANY, CUSTOMER, NOW])
      await db.query(`
        insert into public.customer_case_events (company_id, customer_case_id, customer_id, event_type, event_status, message, created_at)
        select $1::uuid, gen_random_uuid(), $2::uuid, 'support_customer_message', 'info', 'recent' || g,
               $3::timestamptz - g * interval '5 minutes'
        from generate_series(1, 5) g`, [COMPANY, CUSTOMER, NOW])
      await db.query(`
        insert into public.customer_case_events (company_id, customer_case_id, customer_id, event_type, event_status, message, created_at)
        select case when g % 4 = 0 then $2::uuid else $1::uuid end, gen_random_uuid(), gen_random_uuid(),
               case when g % 3 = 0 then 'status_changed' else 'support_customer_message' end, 'info', 'other' || g,
               $3::timestamptz - (g % 3500) * interval '1 second'
        from generate_series(1, 20000) g`, [COMPANY, OTHER_COMPANY, NOW])
      await db.exec('analyze public.customer_case_events')

      await db.exec(`prepare quota(uuid, uuid, timestamptz) as ${quotaStatement()}`)
      const run = async () => Number((await db.query<{ count: number }>(`execute quota('${COMPANY}', '${CUSTOMER}', '${NOW}')`)).rows[0].count)
      const plan = async (mode: 'force_custom_plan' | 'force_generic_plan') => {
        await db.exec(`set plan_cache_mode = ${mode}`)
        return explain(db, `execute quota('${COMPANY}', '${CUSTOMER}', '${NOW}')`, [], 'analyze, buffers, costs off, timing off, summary off')
      }

      expect(await run()).toBe(5)
      for (const mode of ['force_custom_plan', 'force_generic_plan'] as const) {
        const before = await plan(mode)
        expect(before).not.toContain(INDEX)
        expect(before).toMatch(/Rows Removed by (Filter|Index Recheck): \d{4,}/)
      }

      await db.exec(migration)
      await db.exec('analyze public.customer_case_events')
      await db.exec('deallocate quota')
      await db.exec(`prepare quota(uuid, uuid, timestamptz) as ${quotaStatement()}`)

      for (const mode of ['force_custom_plan', 'force_generic_plan'] as const) {
        const after = await plan(mode)
        expect(after, mode).toMatch(new RegExp(`Index (Only )?Scan using ${INDEX} on customer_case_events`))
        expect(after, mode).not.toMatch(/Rows Removed by Filter: \d{3,}/)
        expect(after, mode).toMatch(/actual rows=5 /)
      }
      expect(await run()).toBe(5)
    } finally {
      await db.close()
    }
  }, 120_000)
})
