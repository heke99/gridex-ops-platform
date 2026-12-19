// H36 F013: only the account owner may send completions from Mina sidor.
// Portal accounts with the role 'billing' or 'viewer' could submit contact and
// metering point changes through gridex_submit_portal_completion_v1, which never
// read the account role. Installs the real completion migration and the forward
// fix in PGlite. Two companies: an owner of company A is still refused for B.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const FIX = 'supabase/migrations/20261219460000_portal_completion_owner_only.sql'
const id = (n: number) => `f0130000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const companyA = id(1), companyB = id(2), customerA = id(3), customerB = id(4)
const owner = id(10), billing = id(11), viewer = id(12), ownerB = id(13)
const session = (user: string) => id(Number.parseInt(user.slice(-4), 16) + 100)
let db: PGlite

const tables = `
  do $roles$ begin
    if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $roles$;
  create schema auth;
  create table auth.users(id uuid primary key, deleted_at timestamptz, banned_until timestamptz);
  create table auth.sessions(id uuid primary key, user_id uuid not null, not_after timestamptz);
  create table public.customers(id uuid primary key, company_id uuid not null, merged_into_customer_id uuid);
  create table public.customer_portal_accounts(id uuid primary key default gen_random_uuid(), user_id uuid not null,
    customer_id uuid not null, company_id uuid, is_active boolean not null, status text not null, role text not null,
    activated_at timestamptz);
  create table public.customer_sites(id uuid primary key, company_id uuid not null, customer_id uuid not null);
  create table public.customer_cases(id uuid primary key default gen_random_uuid(), company_id uuid not null, customer_id uuid not null,
    site_id uuid, case_type text, status text, priority text, title text, description text,
    reason_category text, next_action text, source text, metadata jsonb not null default '{}');
  create table public.customer_portal_completions(id uuid primary key default gen_random_uuid(), company_id uuid not null,
    customer_id uuid not null, site_id uuid, completion_type text not null, status text not null, submitted_payload jsonb,
    result_payload jsonb, created_by_user_id uuid, api_client_id uuid, idempotency_key text, request_hash text,
    linked_case_id uuid, completion_reference text not null default 'completion_' || substr(md5(random()::text), 1, 12),
    created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp());
  create function public.ediel_require_portal_retention_access_v1(uuid, uuid) returns void language sql as 'select';
`

async function install(withFix: boolean) {
  const next = new PGlite()
  await next.exec(tables)
  await next.exec(readFileSync('supabase/migrations/20261123222100_portal_general_completion_case.sql', 'utf8'))
  if (withFix) await next.exec(readFileSync(FIX, 'utf8'))
  return next
}

async function seed(target: PGlite) {
  await target.query('insert into public.customers(id, company_id) values ($1,$2), ($3,$4)', [customerA, companyA, customerB, companyB])
  for (const user of [owner, billing, viewer, ownerB]) {
    await target.query('insert into auth.users(id) values ($1)', [user])
    await target.query('insert into auth.sessions(id, user_id) values ($1,$2)', [session(user), user])
  }
  await target.query(`insert into public.customer_portal_accounts(user_id, customer_id, company_id, is_active, status, role, activated_at)
    values ($1,$5,$6,true,'active','owner',now()), ($2,$5,$6,true,'active','billing',now()),
           ($3,$5,$6,true,'active','viewer',now()), ($4,$7,$8,true,'active','owner',now())`,
  [owner, billing, viewer, ownerB, customerA, companyA, customerB, companyB])
}

const submit = (target: PGlite, user: string, input: { company?: string; customer?: string; attempt?: number } = {}) =>
  target.query<{ r: Record<string, unknown> }>(
    'select public.gridex_submit_portal_completion_v1($1,$2,$3,$4,$5,null,$6,$7::jsonb) as r',
    [input.company ?? companyA, input.customer ?? customerA, user, session(user), id(input.attempt ?? 500),
      'contact_update', JSON.stringify({ phone: '0701234567' })],
  ).then(result => result.rows[0]!.r)

const completions = async (target: PGlite) =>
  (await target.query<{ n: number }>('select count(*)::int n from public.customer_portal_completions')).rows[0]!.n

beforeAll(async () => { db = await install(true) })
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`truncate public.customer_cases, public.customer_portal_completions, gridex_portal_intake.portal_attempts,
    public.customers, public.customer_portal_accounts, auth.users, auth.sessions cascade`)
  await seed(db)
})

describe('F013: completions from Mina sidor need the owner role', () => {
  it('lets the owner submit and replay the same attempt', async () => {
    const first = await submit(db, owner)
    expect(first).toMatchObject({ replayed: false })
    await expect(submit(db, owner)).resolves.toMatchObject({ receipt: first.receipt, replayed: true })
    expect(await completions(db)).toBe(1)
  })

  it.each([['billing', billing], ['viewer', viewer]])('refuses a %s account without writing anything', async (_role, user) => {
    await expect(submit(db, user)).rejects.toThrow(/portal_intake_owner_required/)
    expect(await completions(db)).toBe(0)
  })

  it('refuses a non-owner replay of an owner attempt id', async () => {
    await submit(db, owner)
    await expect(submit(db, viewer)).rejects.toThrow(/portal_intake_owner_required/)
    expect(await completions(db)).toBe(1)
  })

  it('keeps the company boundary: an owner in company B cannot submit for company A', async () => {
    await expect(submit(db, ownerB)).rejects.toThrow(/portal_intake_customer_forbidden/)
    await expect(submit(db, ownerB, { company: companyB, customer: customerA })).rejects.toThrow(/portal_intake_customer_forbidden/)
    await expect(submit(db, ownerB, { company: companyB, customer: customerB })).resolves.toMatchObject({ replayed: false })
    expect(await completions(db)).toBe(1)
  })

  it('was open to every account role before the forward fix', async () => {
    const before = await install(false)
    try {
      await seed(before)
      await expect(submit(before, viewer)).resolves.toMatchObject({ replayed: false })
    } finally {
      await before.close()
    }
  })
})
