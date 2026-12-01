// API-140, API-141: the status read's activity predicates are served by tenant-scoped indexes.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8')
const migration = readFileSync(new URL('../supabase/migrations/20261201170100_website_application_status_activity_indexes.sql', import.meta.url), 'utf8')

function table(name: string) {
  const match = schema.match(new RegExp(`^CREATE TABLE public\\.${name} \\([\\s\\S]*?^\\);$`, 'm'))?.[0]
  if (!match) throw new Error(`Canonical ${name} table missing`)
  return match
}

describe('website application status activity indexes (API-140/141)', () => {
  it('serves the communication and continuation lookups from indexes after the migration', async () => {
    const { PGlite } = await import('@electric-sql/pglite')
    const db = new PGlite()
    try {
      await db.exec(table('communication_logs'))
      await db.exec(table('customer_operation_jobs'))
      await db.exec(`create index communication_logs_application_metadata_idx on public.communication_logs
        using btree (company_id, ((metadata ->> 'application_id'::text)), created_at desc) where (metadata ? 'application_id'::text)`)
      await db.exec('set enable_seqscan = off')
      const company = '00000000-0000-4000-8000-000000000001'
      const application = '00000000-0000-4000-8000-000000000002'
      const plan = async (sql: string) => (await db.query<{ 'QUERY PLAN': string }>(`explain ${sql}`)).rows.map(row => row['QUERY PLAN']).join('\n')
      const logs = `select id from public.communication_logs where company_id = '${company}'
        and (metadata ->> 'application_id') = '${application}' and metadata @> '{"application_id":"${application}"}'
        order by created_at desc, id desc limit 50`
      const jobs = `select id from public.customer_operation_jobs where company_id = '${company}'
        and (payload ->> 'application_id') = '${application}' and payload @> '{"application_id":"${application}"}'
        and job_type = 'customer_application_continuation' order by created_at desc limit 1`
      expect(await plan(logs)).not.toMatch(/communication_logs_application_id_expr_idx/)
      expect(await plan(jobs)).not.toMatch(/customer_operation_jobs_application_continuation_payload_idx/)
      await db.exec(migration)
      expect(await plan(logs)).toMatch(/communication_logs_application_id_expr_idx/)
      expect(await plan(jobs)).toMatch(/customer_operation_jobs_application_continuation_payload_idx/)
    } finally {
      await db.close()
    }
  }, 30_000)
})
