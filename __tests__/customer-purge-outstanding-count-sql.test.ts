// finding: review of #1431 (customer data purge cron reported 'complete' while the
// file queue silently hid rows). 20261214800000 adds a tenant-scoped count of
// outstanding purge file rows, including the rows gridex_customer_data_purge_file_queue_v1
// excludes (attempts >= p_max_attempts, 'deleting' with an unexpired lease).
// Runs the actual queue table and queue function from 20261205100000 in PGlite.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const base = readFileSync('supabase/migrations/20261205100000_customer_derived_data_purge.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20261214800000_customer_purge_outstanding_count.sql', 'utf8')
const fn = 'public.gridex_customer_data_purge_file_outstanding_v1(uuid,integer)'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const hash = 'a'.repeat(64)

function slice(sql: string, start: RegExp, end: string) {
  const m = start.exec(sql)
  if (!m) throw new Error('Missing in actual migration: ' + start)
  const stop = sql.indexOf(end, m.index)
  return sql.slice(m.index, stop + end.length)
}
const queueTable = slice(base, /^CREATE TABLE public\.customer_data_purge_storage_queue \(/m, '\n);')
  + '\n' + slice(base, /^ALTER TABLE public\.customer_data_purge_storage_queue ENABLE/m, '\n')
  + slice(base, /^REVOKE ALL ON public\.customer_data_purge_storage_queue/m, '\n')
const queueFn = slice(base, /^CREATE FUNCTION public\.gridex_customer_data_purge_file_queue_v1\(/m,
  'GRANT EXECUTE ON FUNCTION public.gridex_customer_data_purge_file_queue_v1(uuid, integer) TO service_role;')

let db: PGlite
type Counts = { outstanding: number; exhausted: number; leased: number; stalled: number }

async function svc<T>(sql: string, params: unknown[] = []) {
  await db.exec('set local role service_role')
  try { return (await db.query<T>(sql, params)).rows } finally { await db.exec('reset role') }
}
const outstanding = async (company: string | null, max = 4) =>
  (await svc<{ r: Counts }>('select public.gridex_customer_data_purge_file_outstanding_v1($1, $2) r', [company, max]))[0].r
const queued = async (company: string, max = 4) =>
  (await svc<{ queue_id: string }>('select queue_id from public.gridex_customer_data_purge_file_queue_v1($1, $2)', [company, max])).length

async function row(company: string, status: string, attempts = 0, lease: string | null = null) {
  await db.query(`insert into public.customer_data_purge_storage_queue
    (company_id, customer_id, run_id, source_table, source_id, bucket, storage_path, path_sha256, status, attempts, lease_expires_at, deleted_at)
    values ($1, gen_random_uuid(), gen_random_uuid(), 'customer_case_attachments', gen_random_uuid(), 'b', 'p', $2, $3, $4,
      ${lease === null ? 'null' : `now() + interval '${lease}'`}, ${status === 'deleted' ? 'now()' : 'null'})`,
  [company, hash, status, attempts])
}

describe('customer purge outstanding file count (20261214800000)', () => {
  beforeAll(async () => {
    db = new PGlite()
    await db.exec('create role anon; create role authenticated; create role service_role; grant usage on schema public to service_role;')
    await db.exec(queueTable)
    await db.exec(queueFn)
    await db.exec(migration)
  })
  beforeEach(async () => { await db.exec('begin') })
  afterEach(async () => { await db.exec('rollback') })
  afterAll(async () => { await db?.close() })

  it('is a SECURITY DEFINER function with an empty search_path, executable only by service_role', async () => {
    const meta = (await db.query<{ secdef: boolean; config: string[]; volatile: string }>(
      `select prosecdef secdef, proconfig config, provolatile volatile from pg_proc where oid = $1::regprocedure`, [fn])).rows[0]
    expect(meta).toEqual({ secdef: true, config: ['search_path=""'], volatile: 's' })
    for (const role of ['public', 'anon', 'authenticated']) {
      const ok = role === 'public'
        ? (await db.query<{ ok: boolean }>(`select exists (select from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            where p.oid = $1::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE') ok`, [fn])).rows[0].ok
        : (await db.query<{ ok: boolean }>('select has_function_privilege($1, $2, \'EXECUTE\') ok', [role, fn])).rows[0].ok
      expect(ok, role).toBe(false)
    }
    expect((await db.query<{ ok: boolean }>('select has_function_privilege(\'service_role\', $1, \'EXECUTE\') ok', [fn])).rows[0].ok).toBe(true)
    for (const role of ['anon', 'authenticated']) {
      await db.exec('savepoint s')
      await db.exec(`set local role ${role}`)
      await expect(db.query(`select public.gridex_customer_data_purge_file_outstanding_v1('${A}', 4)`)).rejects.toThrow(/permission denied/)
      await db.exec('rollback to savepoint s')
    }
  })

  it('counts exhausted and leased rows that the queue function hides', async () => {
    await row(A, 'failed', 4) // exhausted: attempts reached the cap
    await row(A, 'pending', 5) // exhausted
    await row(A, 'deleting', 0, '5 minutes') // leased to a worker
    expect(await queued(A)).toBe(0)
    expect(await outstanding(A)).toEqual({ outstanding: 3, exhausted: 2, leased: 1, stalled: 0 })
  })

  it('counts pending, failed and expired-lease rows (also returned by the queue); ignores deleted and blocked', async () => {
    await row(A, 'pending')
    await row(A, 'failed', 1)
    await row(A, 'deleting', 0, '-1 minute') // expired lease: reclaimable
    await row(A, 'deleted')
    await row(A, 'blocked')
    expect(await queued(A)).toBe(3)
    expect(await outstanding(A)).toEqual({ outstanding: 3, exhausted: 0, leased: 0, stalled: 0 })
  })

  it('a deleting row without a lease is stalled (the queue never returns it)', async () => {
    await row(A, 'deleting', 0, null)
    expect(await queued(A)).toBe(0)
    expect(await outstanding(A)).toEqual({ outstanding: 1, exhausted: 0, leased: 0, stalled: 1 })
  })

  it('every outstanding row is either returned by the queue or classified as exhausted, leased or stalled', async () => {
    for (const [status, attempts, lease] of [['pending', 0, null], ['pending', 3, null], ['failed', 4, null], ['failed', 9, null],
      ['deleting', 0, '1 minute'], ['deleting', 0, '-1 minute'], ['deleting', 4, '1 minute'], ['deleting', 1, null]] as const) {
      await row(A, status, attempts, lease)
    }
    for (const max of [1, 2, 4, 10]) {
      const c = await outstanding(A, max)
      expect(c.outstanding, `max ${max}`).toBe(8)
      expect((await queued(A, max)) + c.exhausted + c.leased + c.stalled, `max ${max}`).toBe(c.outstanding)
    }
  })

  it('uses the same cap floor as the queue (p_max_attempts below 1 counts as 1)', async () => {
    await row(A, 'pending', 0)
    await row(A, 'pending', 1)
    expect(await queued(A, 0)).toBe(1)
    expect(await outstanding(A, 0)).toEqual({ outstanding: 2, exhausted: 1, leased: 0, stalled: 0 })
  })

  it('is tenant scoped: counts only the given company', async () => {
    await row(A, 'pending')
    await row(B, 'failed', 4)
    await row(B, 'deleting', 0, '5 minutes')
    expect(await outstanding(A)).toEqual({ outstanding: 1, exhausted: 0, leased: 0, stalled: 0 })
    expect(await outstanding(B)).toEqual({ outstanding: 2, exhausted: 1, leased: 1, stalled: 0 })
    expect(await outstanding('33333333-3333-4333-8333-333333333333')).toEqual({ outstanding: 0, exhausted: 0, leased: 0, stalled: 0 })
  })

  it('requires a company id and a cap (fails closed)', async () => {
    for (const [company, max] of [[null, 4], [A, null]] as const) {
      await db.exec('savepoint s')
      await db.exec('set local role service_role')
      await expect(db.query('select public.gridex_customer_data_purge_file_outstanding_v1($1, $2)', [company, max]))
        .rejects.toThrow(/customer_data_purge_invalid_arguments/)
      await db.exec('rollback to savepoint s')
    }
  })

  it('does not change the applied queue function', async () => {
    const src = (await db.query<{ s: string }>(
      `select prosrc s from pg_proc where oid = 'public.gridex_customer_data_purge_file_queue_v1(uuid,integer)'::regprocedure`)).rows[0].s
    expect(queueFn).toContain(src.trim())
    expect(migration).not.toMatch(/FUNCTION public\.gridex_customer_data_purge_file_queue_v1/)
  })
})
