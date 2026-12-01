// scenario: K19, K20
// Runs the applied migration 20261123222100 (gridex_submit_portal_completion_v1)
// in PGlite on declared column ports. K19: a failing case write leaves neither a
// completion nor an attempt receipt behind. K20: the natural retry with the same
// attempt id reuses the same completion and case; a different payload under the
// same attempt is a conflict. RLS, triggers and the full schema are not installed.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'

const migration = readFileSync('supabase/migrations/20261123222100_portal_general_completion_case.sql', 'utf8')
const id = (n: number) => `5c3e0019-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), customer = id(2), user = id(3), session = id(4), site = id(5), otherCompany = id(6)
let db: PGlite

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key, deleted_at timestamptz, banned_until timestamptz);
    create table auth.sessions(id uuid primary key, user_id uuid not null, not_after timestamptz);
    create table public.customers(id uuid primary key, company_id uuid not null, merged_into_customer_id uuid);
    create table public.customer_portal_accounts(id uuid primary key default gen_random_uuid(), user_id uuid not null,
      customer_id uuid not null, company_id uuid, is_active boolean not null, status text not null, activated_at timestamptz);
    create table public.customer_sites(id uuid primary key, company_id uuid not null, customer_id uuid not null);
    create table public.customer_cases(id uuid primary key default gen_random_uuid(), company_id uuid not null, customer_id uuid not null,
      site_id uuid, case_type text, status text, priority text, title text, description text, reason_category text,
      next_action text, source text, metadata jsonb not null default '{}');
    create table public.customer_portal_completions(id uuid primary key default gen_random_uuid(), company_id uuid not null,
      customer_id uuid not null, site_id uuid, completion_type text not null, status text not null, submitted_payload jsonb,
      result_payload jsonb, created_by_user_id uuid, api_client_id uuid, idempotency_key text, request_hash text,
      linked_case_id uuid, completion_reference text not null default 'completion_' || substr(md5(random()::text), 1, 12),
      created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp());
    create function public.ediel_require_portal_retention_access_v1(uuid, uuid) returns void language sql as 'select';
    create table public.fault(on_case boolean not null);
    insert into public.fault values (false);
    create function public.case_fault() returns trigger language plpgsql as $$
      begin if (select on_case from public.fault) then raise exception 'synthetic case write failure'; end if; return new; end $$;
    create trigger case_fault before insert on public.customer_cases for each row execute function public.case_fault();
  `)
  await db.exec(migration)
})
afterAll(async () => { await db.close() })

beforeEach(async () => {
  await db.exec(`truncate public.customer_cases, public.customer_portal_completions, gridex_portal_intake.portal_attempts,
    public.customers, public.customer_portal_accounts, public.customer_sites, auth.users, auth.sessions;
    update public.fault set on_case = false;`)
  await db.query('insert into public.customers values ($1, $2, null)', [customer, company])
  await db.query('insert into auth.users values ($1, null, null)', [user])
  await db.query('insert into auth.sessions values ($1, $2, null)', [session, user])
  await db.query(`insert into public.customer_portal_accounts(user_id, customer_id, company_id, is_active, status, activated_at)
    values ($1, $2, $3, true, 'active', now())`, [user, customer, company])
  await db.query('insert into public.customer_sites values ($1, $2, $3)', [site, company, customer])
})

const submit = (attempt: string, payload: Record<string, string>, companyId = company) => db.query<{ r: { caseId: string; receipt: string; replayed: boolean } }>(
  'select public.gridex_submit_portal_completion_v1($1,$2,$3,$4,$5,$6,$7,$8::jsonb) as r',
  [companyId, customer, user, session, attempt, site, 'missing_information', JSON.stringify(payload)],
).then(result => result.rows[0]!.r)
const counts = async () => (await db.query<{ completions: number; cases: number; attempts: number }>(`select
  (select count(*)::int from public.customer_portal_completions) completions,
  (select count(*)::int from public.customer_cases) cases,
  (select count(*)::int from gridex_portal_intake.portal_attempts) attempts`)).rows[0]

it('K19: a failed case write rolls back the completion and the attempt receipt', async () => {
  await db.exec('update public.fault set on_case = true')
  await expect(submit(id(100), { facilityId: '735999000000000010' })).rejects.toThrow(/synthetic case write failure/)
  expect(await counts()).toEqual({ completions: 0, cases: 0, attempts: 0 })
})

it('K20: the retry after an error reuses one completion and one linked case', async () => {
  await db.exec('update public.fault set on_case = true')
  await expect(submit(id(101), { facilityId: '735999000000000010' })).rejects.toThrow()
  await db.exec('update public.fault set on_case = false')
  const first = await submit(id(101), { facilityId: '735999000000000010' })
  const again = await submit(id(101), { facilityId: '735999000000000010' })
  expect(first.replayed).toBe(false)
  expect(again).toMatchObject({ caseId: first.caseId, receipt: first.receipt, replayed: true })
  expect(await counts()).toEqual({ completions: 1, cases: 1, attempts: 1 })
  const link = (await db.query<{ linked: string; meta: string }>(
    `select p.linked_case_id::text linked, c.metadata->>'completionId' meta from public.customer_portal_completions p
     join public.customer_cases c on c.id = p.linked_case_id`)).rows[0]
  expect(link.linked).toBe(first.caseId)
  expect(link.meta).toBeTruthy()
})

it('K20: a different payload under the same attempt is a conflict, not a second case', async () => {
  await submit(id(102), { facilityId: '735999000000000010' })
  await expect(submit(id(102), { facilityId: '735999000000000099' })).rejects.toThrow(/portal_intake_attempt_conflict/)
  expect(await counts()).toEqual({ completions: 1, cases: 1, attempts: 1 })
})

it('refuses another tenant for the same customer', async () => {
  await expect(submit(id(103), { facilityId: '1' }, otherCompany)).rejects.toThrow(/portal_intake_customer_forbidden/)
  expect(await counts()).toEqual({ completions: 0, cases: 0, attempts: 0 })
})
