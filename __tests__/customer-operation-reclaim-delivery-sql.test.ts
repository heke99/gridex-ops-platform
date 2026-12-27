// Worker + canonical SQL. Only the continuation, event sink and unrelated
// GDPR decision are fixtures. No wall-clock sleeps to simulate expired locks.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { functionDdl, tableDdl } from './helpers/canonicalPgliteSchema'
import { processCustomerOperationJobs } from '@/lib/customer-operations/automation'
import { updateJob } from '@/lib/customer-operations/automation.part-1'

const io = vi.hoisted(() => ({ next: vi.fn(), emit: vi.fn() }))
const db = new PGlite()
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { pgliteServiceClient } = await import('./helpers/pgliteServiceClient')
  return { supabaseService: pgliteServiceClient(() => db) }
})
vi.mock('@/lib/website/customerApplications', () => ({ continueWebsiteCustomerApplication: io.next }))
vi.mock('@/lib/customers/customerOperationEvents', () => ({ emitCustomerOperationEvent: io.emit }))

const active = '10000000-0000-4000-8000-000000000001'
const paused = '10000000-0000-4000-8000-000000000002'
const run = () => processCustomerOperationJobs({ workerId: 'original', limit: 1 })
type Claim = { id: string; lock_token: string; locked_by: string; attempts: number; last_error: string | null }
const claim = async () => (await db.query<Claim>("select * from gridex_claim_customer_operation_jobs('replacement',1)")).rows

beforeAll(async () => {
  await db.exec(`
    create role service_role;
    create table companies (id uuid primary key,status text);
    insert into companies values ('${active}','active'), ('${paused}','paused');
    create function gridex_customer_processing_restricted_v1(p_company_id uuid,p_customer_id uuid,p_operation text)
      returns boolean language sql as $$select false$$;
    ${tableDdl('public.customer_operation_jobs')}
    ${functionDdl('public.gridex_claim_customer_operation_jobs')}
    ${functionDdl('public.gridex_terminalize_exhausted_customer_operation_jobs')}
    grant select,update on customer_operation_jobs to service_role;
  `)
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  io.next.mockReset().mockResolvedValue({ status: 'completed', result: {} })
  io.emit.mockClear()
  await db.exec(`
    truncate customer_operation_jobs;
    insert into customer_operation_jobs(company_id,customer_id,job_type,idempotency_key,payload)
      values ('${active}',gen_random_uuid(),'customer_application_continuation','ready',
              jsonb_build_object('application_id',gen_random_uuid()));
  `)
})

it('API-206 protects a renewed lock, then rejects the late heartbeat and completion after reclaim', async () => {
  const started = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  io.next.mockImplementationOnce(async () => {
    started.resolve()
    await gate.promise
    return { status: 'completed', result: {} }
  })
  const expire = () => db.exec(`update customer_operation_jobs
    set locked_at=now()-interval '16 minutes', heartbeat_at=now()-interval '16 minutes'`)
  const snapshot = async () => (await db.query<Claim & { stale: boolean; fresh: boolean; status: string }>(`
    select id,lock_token,locked_by,attempts,last_error,status,
           locked_at<now()-interval '15 minutes' as stale, heartbeat_at>now()-interval '1 minute' as fresh
    from customer_operation_jobs`)).rows[0]
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const processing = run()
  try {
    await Promise.race([started.promise, processing.then(result => { throw new Error(JSON.stringify(result)) })])
    const original = await snapshot()
    expect(original).toMatchObject({ locked_by: 'original', attempts: 1, lock_token: expect.any(String) })
    await expire()
    await vi.advanceTimersByTimeAsync(60_001)
    await vi.waitFor(async () => expect(await snapshot()).toMatchObject({ ...original, stale: true, fresh: true }))
    expect(await claim()).toEqual([])

    await expire()
    const replacements = await claim()
    expect(replacements).toMatchObject([{ id: original.id, locked_by: 'replacement', attempts: 2,
      lock_token: expect.any(String), last_error: 'stale_customer_operation_lock_reclaimed' }])
    const [replacement] = replacements
    expect(replacement.lock_token).not.toBe(original.lock_token)
    await db.exec("update customer_operation_jobs set heartbeat_at=now()-interval '2 minutes'")
    await vi.advanceTimersByTimeAsync(60_001)
    gate.resolve()
    expect(await processing).toMatchObject({ claimed: 1, completed: 0, statusNotPersisted: 1,
      errors: [expect.stringContaining('customer_operation_job_lock_lost')] })
    expect(await snapshot()).toMatchObject({ status: 'running', fresh: false, lock_token: replacement.lock_token })
    expect(io.emit).not.toHaveBeenCalled()
    await updateJob(replacement, { status: 'completed', lock_token: null, locked_by: null, locked_at: null })
    expect(await snapshot()).toMatchObject({ status: 'completed', lock_token: null, attempts: 2 })
  } finally {
    gate.resolve()
    vi.useRealTimers()
    await processing
  }
}, 30_000)

it('API-207 bounds exhausted jobs separately from work claimed and preserves ineligible jobs', async () => {
  await db.exec(`
    insert into customer_operation_jobs(company_id,customer_id,job_type,idempotency_key,attempts)
      select '${active}',gen_random_uuid(),'customer_application_continuation','exhausted-'||i,5
      from generate_series(1,1200) i;
    insert into customer_operation_jobs(company_id,customer_id,job_type,idempotency_key,attempts,status,
      run_after,locked_at,heartbeat_at,lock_token,locked_by)
      select '${active}',gen_random_uuid(),'customer_application_continuation',label,5,'running',
             now()-interval '1 day',now()-interval '1 hour',beat,gen_random_uuid(),'first'
      from (values ('expired',now()-interval '16 minutes'),('renewed',now())) v(label,beat);
    insert into customer_operation_jobs(company_id,customer_id,job_type,idempotency_key,attempts,
      run_after,lifecycle_blocked_by_tenant)
      select company_id::uuid,gen_random_uuid(),'customer_application_continuation',label,5,scheduled,blocked
      from (values ('${paused}','paused',now()-interval '1 week',false),
                   ('${active}','blocked',now()-interval '1 week',true),
                   ('${active}','future',now()+interval '1 week',false)) v(company_id,label,scheduled,blocked);
  `)
  const counts = async () => (await db.query(`
    select count(*) filter (where status='failed')::int as failed,
           count(*) filter (where status='completed')::int as completed,
           count(*) filter (where status='queued')::int as queued,
           count(*) filter (where status='running')::int as running from customer_operation_jobs`)).rows[0]
  const protectedJobs = async () => (await db.query(`select * from customer_operation_jobs
    where idempotency_key in ('renewed','paused','blocked','future') order by id`)).rows
  const untouched = await protectedJobs()
  expect(untouched).toHaveLength(4)
  expect(await run()).toMatchObject({ claimed: 1, completed: 1, exhaustedTerminalized: 1, errors: [] })
  expect(io.next).toHaveBeenCalledTimes(1)
  expect(await counts()).toEqual({ failed: 1, completed: 1, queued: 1203, running: 1 })
  expect((await db.query(`select * from customer_operation_jobs where status='failed'`)).rows)
    .toMatchObject([{ idempotency_key: 'expired', stale_reason: 'retry_exhausted_after_stale_lock',
      last_error_code: 'retry_exhausted', locked_at: null, heartbeat_at: null, lock_token: null, locked_by: null }])
  expect(await claim()).toEqual([])
  for (const [limit, expected] of [[7, 7], [10_000, 500], [500, 500], [500, 193], [500, 0]]) {
    const result = await db.query('select gridex_terminalize_exhausted_customer_operation_jobs($1) as n', [limit])
    expect(result.rows).toEqual([{ n: expected }])
  }
  expect(await counts()).toEqual({ failed: 1201, completed: 1, queued: 3, running: 1 })
  expect(await protectedJobs()).toEqual(untouched)
}, 30_000)
