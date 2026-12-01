// API-134: the rate limiter's per-window cleanup must use its time index and keep its semantics.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const migration = readFileSync('supabase/migrations/20261201180100_integration_api_rate_limit_cleanup_bound.sql', 'utf8')
const client = '00000000-0000-4000-8000-0000000000a1'
const company = '00000000-0000-4000-8000-0000000000c1'
let db: PGlite

// Transaction-local counters are maintained by this backend without a stats flush.
async function bucketScans() {
  const { rows } = await db.query<{ seq_scan: number; idx_scan: number }>(
    `SELECT seq_scan::int, idx_scan::int FROM pg_stat_xact_user_tables WHERE relname = 'integration_api_rate_limit_buckets'`,
  )
  return rows[0]
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE service_role; CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE public.integration_api_clients (id uuid PRIMARY KEY, company_id uuid NOT NULL, status text NOT NULL);
    CREATE TABLE public.integration_api_rate_limit_buckets (
      api_client_id uuid NOT NULL, company_id uuid NOT NULL, route text NOT NULL,
      window_started_at timestamptz NOT NULL, request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0),
      updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (api_client_id, route, window_started_at));
    CREATE INDEX integration_api_rate_limit_buckets_cleanup_idx ON public.integration_api_rate_limit_buckets (window_started_at);
  `)
  await db.query(`INSERT INTO public.integration_api_clients VALUES ($1, $2, 'active')`, [client, company])
  await db.exec(migration)
})
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec('DELETE FROM public.integration_api_rate_limit_buckets')
  await db.query(
    `INSERT INTO public.integration_api_rate_limit_buckets (api_client_id, company_id, route, window_started_at, request_count)
     SELECT $1::uuid, $2::uuid, '/old/' || g, clock_timestamp() - interval '3 hours', 1 FROM generate_series(1, 3) g
     UNION ALL SELECT $1::uuid, $2::uuid, '/recent/' || g, clock_timestamp() - interval '30 minutes', 1 FROM generate_series(1, 200) g`,
    [client, company],
  )
})

describe('integration API rate limiter cleanup', () => {
  it('deletes only expired buckets when a new window opens and counts the request', async () => {
    const { rows } = await db.query<{ allowed: boolean; request_count: number }>(
      `SELECT * FROM public.integration_api_rate_limit_check($1, '/api/v1/x', 2, 60)`, [client],
    )
    expect(rows[0]).toMatchObject({ allowed: true, request_count: 1 })
    const left = await db.query<{ old: number; recent: number }>(`SELECT
      count(*) FILTER (WHERE route LIKE '/old/%')::int AS old, count(*) FILTER (WHERE route LIKE '/recent/%')::int AS recent
      FROM public.integration_api_rate_limit_buckets`)
    expect(left.rows[0]).toEqual({ old: 0, recent: 200 })

    const second = await db.query<{ allowed: boolean; request_count: number }>(
      `SELECT * FROM public.integration_api_rate_limit_check($1, '/api/v1/x', 2, 60)`, [client],
    )
    expect(second.rows[0]).toMatchObject({ allowed: true, request_count: 2 })
  })

  it('finds expired buckets through the time index instead of scanning the counter table', async () => {
    await db.exec('ANALYZE public.integration_api_rate_limit_buckets; BEGIN; SET LOCAL enable_seqscan = off')
    const before = await bucketScans()
    await db.query(`SELECT * FROM public.integration_api_rate_limit_check($1, '/api/v1/y', 2, 60)`, [client])
    const after = await bucketScans()
    await db.exec('ROLLBACK')
    expect(after.seq_scan - before.seq_scan).toBe(0)
    expect(after.idx_scan - before.idx_scan).toBeGreaterThan(0)
  })
})
