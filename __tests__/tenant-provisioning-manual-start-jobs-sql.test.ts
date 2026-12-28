// Exercise the actual claim RPC. Only the company catalogue and tenant decision
// are reduced here. The lifecycle test supplies the complete onboarding flow.
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { functionDdl, tableDdl, tableIndexes } from './helpers/canonicalPgliteSchema'
import { applyForwardMigration } from './helpers/forwardMigration'

const migration = '20270120679098_tenant_provisioning_manual_start_jobs.sql'
const A = '10000000-0000-4000-8000-000000000001'
const B = '10000000-0000-4000-8000-000000000002'
const denied = '10000000-0000-4000-8000-000000000003'
const manual = ['legal_profile', 'email_configuration', 'capability_review', 'onboarding_tasks', 'admin_access', 'ediel_configuration']
const rpc = 'public.canonical_claim_company_provisioning_jobs'
let db: PGlite

type Job = { company_id: string; job_key: string; idempotency_key: string; attempt_count: number; lease_token: string | null }
type StoredJob = Job & { id: string; status: string }
async function claim(limit = 20) {
  await db.exec('set local role service_role')
  try {
    return (await db.query<Job>(`select * from ${rpc}('local-worker', $1, 300)`, [limit])).rows
  } finally { await db.exec('reset role') }
}
const jobs = async () => (await db.query<StoredJob>('select * from company_provisioning_jobs order by id')).rows
const metadata = async () => (await db.query(`select to_jsonb(p) - 'prosrc' as properties
  from pg_proc p where p.oid = '${rpc}(text,integer,integer)'::regprocedure`)).rows

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role service_role;
    create sequence gridex_provisioning_claim_turn_seq;
    create table companies(id uuid primary key, status text not null);
    insert into companies values ('${A}', 'onboarding'), ('${B}', 'active'), ('${denied}', 'active');
    create function canonical_tenant_operation_decision(uuid, text) returns table(allowed boolean)
      language sql as $$ select $1 <> '${denied}'::uuid and $2 = 'tenant.provisioning.execute' $$;
  `)
  for (const table of ['public.company_provisioning_jobs', 'public.canonical_provisioning_requests']) {
    await db.exec(tableDdl(table))
    for (const ddl of tableIndexes(table)) await db.exec(ddl)
  }
  await db.exec(functionDdl(rpc))
  await db.exec(`
    revoke all on function ${rpc}(text,integer,integer) from public;
    grant execute on function ${rpc}(text,integer,integer) to service_role;
    begin;
    insert into canonical_provisioning_requests(company_id,idempotency_key) values ('${A}','onboarding-a');
    insert into company_provisioning_jobs(company_id,job_key,idempotency_key)
      select '${A}',key,'onboarding-a' from unnest(array['${manual.join("','")}']) key;
    insert into company_provisioning_jobs(company_id,job_key,idempotency_key,status,attempt_count,dead_letter_at,last_error_code)
      values ('${B}','legacy','failed-before','dead_letter',5,now(),'unhandled');
    commit;
  `)
  const before = await jobs()
  const properties = await metadata()
  await applyForwardMigration(db, migration)
  expect(await jobs()).toEqual(before)
  expect(await metadata()).toEqual(properties)
}, 30_000)

beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db.close() })

it('keeps all six manual records untouched and leases both the invitation and Ediel revalidation', async () => {
  const before = await jobs()
  expect(before.filter(row => row.attempt_count === 0)).toHaveLength(6)
  expect(await claim()).toEqual([])
  await db.exec(`insert into company_provisioning_jobs(company_id,job_key,idempotency_key) values
    ('${A}','auth_invite','invite-a'), ('${A}','ediel_readiness_revalidate','snapshot-a')`)
  const leased = await claim()
  expect(leased.map(job => job.job_key).sort()).toEqual(['auth_invite', 'ediel_readiness_revalidate'])
  expect(leased.every(job => job.attempt_count === 1 && job.lease_token)).toBe(true)
  expect(await claim()).toEqual([])
  expect((await jobs()).filter(row => before.some(old => old.id === row.id))).toEqual(before)
})

it('preserves a prior retry while the worker still receives unrelated, older and unknown jobs', async () => {
  await db.exec(`
    update company_provisioning_jobs set status='retry',attempt_count=2,last_error_code='unsupported_provisioning_job'
      where job_key='admin_access';
    -- Change a single discriminator per job. Every case must stay visible.
    insert into company_provisioning_jobs(company_id,job_key,idempotency_key,created_at)
      select mismatched.*, origin.created_at
      from canonical_provisioning_requests origin cross join (values
        ('${A}'::uuid,'admin_access','earlier-key'),
        ('${B}'::uuid,'legal_profile','onboarding-a'),
        ('${A}'::uuid,'unknown_job','onboarding-a')
      ) as mismatched(company_id,job_key,idempotency_key)
      where origin.idempotency_key='onboarding-a';
    insert into canonical_provisioning_requests(company_id,idempotency_key) values ('${B}','onboarding-b');
    insert into company_provisioning_jobs(company_id,job_key,idempotency_key,created_at)
      values ('${B}','ediel_configuration','onboarding-b',now()-interval '1 day');
  `)
  const before = await jobs()
  const leased = await claim()
  expect(leased.map(job => job.job_key).sort()).toEqual(['admin_access','ediel_configuration','legal_profile','unknown_job'])
  expect(leased.find(job => job.job_key === 'admin_access')?.idempotency_key).toBe('earlier-key')
  const retry = before.find(row => row.status === 'retry')
  expect(retry).toBeDefined()
  expect(await jobs()).toContainEqual(retry)
})

it('honours tenant decisions and fair limits, coalesces old snapshots and reclaims an expired lease', async () => {
  await db.exec(`
    insert into company_provisioning_jobs(company_id,job_key,idempotency_key,available_at,created_at) values
      ('${denied}','auth_invite','denied',now()-interval '3 days',now()),
      ('${A}','auth_invite','invite-a',now()-interval '2 days',now()),
      ('${A}','ediel_readiness_revalidate','obsolete',now()-interval '2 days',now()-interval '2 days'),
      ('${A}','ediel_readiness_revalidate','current',now()-interval '1 day',now()),
      ('${B}','auth_invite','invite-b',now(),now()),
      ('${B}','auth_invite','later',now()+interval '1 day',now());
  `)
  for (const key of ['invite-a', 'invite-b', 'current']) {
    expect((await claim(1)).map(job => job.idempotency_key)).toEqual([key])
  }
  expect(await claim()).toEqual([])
  const before = await jobs()
  expect(before.find(job => job.idempotency_key === 'obsolete')).toMatchObject({
    status: 'completed', last_error_code: 'superseded_by_newer_revalidation', attempt_count: 0,
  })
  await db.exec("update company_provisioning_jobs set locked_at=now()-interval '1 hour' where idempotency_key='invite-b'")
  const reclaimed = await claim()
  expect(reclaimed).toMatchObject([{ idempotency_key: 'invite-b', attempt_count: 2 }])
  expect(reclaimed[0].lease_token).not.toBe(before.find(row => row.idempotency_key === 'invite-b')?.lease_token)
})
