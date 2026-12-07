// API-208 (finding IDs, not masterplan register IDs)
// Migration 20261201190100: the customer operation claim's bounded priority prefix must be served
// by customer_operation_jobs_priority_claim_idx instead of sorting the whole eligible queue, and
// must claim the same jobs. The migration refuses to build the index on a populated table.
import type { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'
import { functionBody, functionDdl, nestedPlans, readMigration, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'

const TABLE = 'public.customer_operation_jobs'
const INDEX = 'customer_operation_jobs_priority_claim_idx'
const CLAIM = 'public.gridex_claim_customer_operation_jobs'
const migration = readMigration('20261201190100_customer_operation_priority_claim_index.sql')

function migrationSuccessor() {
  const start = migration.indexOf('successor constant text := $body$') + 'successor constant text := $body$'.length
  return migration.slice(start, migration.indexOf('$body$;', start))
}

async function database() {
  const { PGlite } = await import('@electric-sql/pglite')
  const { auto_explain } = await import('@electric-sql/pglite/contrib/auto_explain')
  const db = new PGlite({ extensions: { auto_explain } })
  for (const fn of ['public.gridex_normalize_org_number', 'public.gridex_new_external_tenant_reference']) await db.exec(functionDdl(fn))
  await db.exec(tableDdl('public.companies'))
  await db.exec(tableDdl(TABLE))
  for (const ddl of tableIndexes(TABLE, [INDEX])) await db.exec(ddl)
  // The installed claim body (schema snapshot), which is the migration's successor.
  await db.exec(functionDdl(CLAIM))
  await db.exec(`insert into public.companies (id, name, status) values
    ('10000000-0000-4000-8000-000000000001', 'Active A', 'active'),
    ('10000000-0000-4000-8000-000000000002', 'Onboarding B', 'onboarding'),
    ('10000000-0000-4000-8000-000000000003', 'Suspended C', 'suspended')`)
  return db
}

// 60 000 deterministic jobs: 52 000 overdue queued with mixed priority, 2 000 stale running,
// 2 000 freshly locked running, 2 000 queued in the future, 2 000 exhausted, 2 000 of a suspended tenant.
async function seed(db: PGlite) {
  await db.exec(`insert into public.customer_operation_jobs
    (id, company_id, customer_id, job_type, status, priority, idempotency_key, attempts, max_attempts,
     run_after, locked_at, lock_token, heartbeat_at, created_at)
    select md5('job' || g)::uuid,
           case when g % 30 = 29 then '10000000-0000-4000-8000-000000000003'::uuid
                when g % 2 = 0 then '10000000-0000-4000-8000-000000000001'::uuid
                else '10000000-0000-4000-8000-000000000002'::uuid end,
           md5('customer' || (g % 500))::uuid, 'dispatch_lifecycle_notification',
           case when g % 30 in (1, 2) then 'running' else 'queued' end,
           (50 + (g * 7919) % 200)::smallint, 'job-' || g,
           case when g % 30 = 3 then 5 else 0 end, 5,
           case when g % 30 = 4 then '2099-01-01T00:00:00Z'::timestamptz
                else '2026-01-01T00:00:00Z'::timestamptz + (g % 1000) * interval '1 minute' end,
           case when g % 30 = 1 then '2026-01-01T00:00:00Z'::timestamptz
                when g % 30 = 2 then now() else null end,
           case when g % 30 in (1, 2) then md5('lock' || g)::uuid else null end,
           case when g % 30 = 2 then now() else null end,
           '2026-01-01T00:00:00Z'::timestamptz + g * interval '1 second'
    from generate_series(1, 60000) g`)
  await db.exec('analyze')
}

async function claim(db: PGlite) {
  await db.exec('begin')
  try {
    const { rows, plans } = await nestedPlans(db, `select id from ${CLAIM}('worker-api-208', 20)`)
    return { ids: (rows as Array<{ id: string }>).map((row) => row.id).sort(), plan: plans.find((p) => p.includes('priority_prefix')) ?? '' }
  } finally {
    await db.exec('rollback')
  }
}

describe('API-208 customer operation priority claim index', () => {
  it('claims the same 20 jobs via the priority index instead of sorting the eligible queue', async () => {
    expect(functionBody(CLAIM)).toBe(migrationSuccessor())

    const before = await database()
    let beforeClaim: Awaited<ReturnType<typeof claim>>
    try {
      await seed(before)
      beforeClaim = await claim(before)
      expect(beforeClaim.ids).toHaveLength(20)
      expect(beforeClaim.plan).not.toContain(INDEX)
      expect(beforeClaim.plan).toMatch(/Sort Method: top-N heapsort/)
      expect(beforeClaim.plan).toMatch(/Scan on customer_operation_jobs jobs_1 .*\(actual rows=54000 loops=1\)/)
      // A populated queue is refused instead of building the index under a long lock.
      await expect(before.exec(`begin;\n${migration}\ncommit;`)).rejects.toThrow('customer_operation_priority_index_requires_concurrent_build')
      await before.exec('rollback')
    } finally {
      await before.close()
    }

    const after = await database()
    try {
      await after.exec(`begin;\n${migration}\ncommit;`)
      expect((await after.query(`select indexdef from pg_indexes where indexname = '${INDEX}'`)).rows).toEqual([{
        indexdef: `CREATE INDEX ${INDEX} ON public.customer_operation_jobs USING btree (priority, run_after, created_at) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text]))`,
      }])
      // Re-running the migration is a no-op on the installed successor.
      await after.exec(`begin;\n${migration}\ncommit;`)
      await seed(after)
      const afterClaim = await claim(after)
      // The 2*limit prefix stops after 40 index entries instead of sorting every eligible job.
      expect(afterClaim.plan).toMatch(new RegExp(`Index Scan using ${INDEX} on customer_operation_jobs jobs_1 .*\\(actual rows=40 loops=1\\)`))
      expect(afterClaim.plan).not.toMatch(/Sort Method: top-N heapsort/)
      expect(afterClaim.ids).toEqual(beforeClaim.ids)
    } finally {
      await after.close()
    }
  }, 240_000)
})
