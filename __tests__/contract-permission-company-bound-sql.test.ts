// H20 remainder: contract permissions count only in the company of the handling.
// Before 20261219461000 a permission held in company A also opened contract commands
// in company B. Two companies, synthetic users; the permission helpers are stubbed
// on one grants table, the migration under test is the real file.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const MIGRATION = 'supabase/migrations/20261219461000_contract_permission_company_bound.sql'
const companyA = 'a2000000-0000-4000-8000-00000000000a'
const companyB = 'b2000000-0000-4000-8000-00000000000b'
const publisherA = 'a2000000-0000-4000-8000-000000000001' // contracts.publish in A only, member of both
const publisherB = 'b2000000-0000-4000-8000-000000000002' // contracts.publish in B
const platform = 'c2000000-0000-4000-8000-000000000003'

const base = `
  do $roles$ begin
    if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $roles$;
  create schema auth;
  create function auth.role() returns text language sql stable as $$ select 'service_role' $$;
  create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  create table public.admin_users(user_id uuid, role text, is_active boolean);
  create table public.roles(id uuid primary key, key text, name text);
  create table public.user_roles(user_id uuid, company_id uuid, role_id uuid, role text, status text, is_active boolean);
  create table public.grants(user_id uuid, company_id uuid, permission text);
  create function public.gridex_normalize_platform_role(text) returns text language sql immutable as $$ select lower($1) $$;
  create function public.gridex_has_permission(p_user_id uuid, p_permission text) returns boolean language sql stable
    as $$ select exists(select from public.grants g where g.user_id = p_user_id and g.permission = p_permission) $$;
  create function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text)
    returns boolean language sql stable as $$ select exists(select from public.grants g
      where g.user_id = p_actor_user_id and g.company_id = p_company_id and g.permission = p_permission) $$;
  -- The current two-argument gate, as in 20260727010000.
  create function public.gridex_contract_actor_has_permission(p_actor_user_id uuid, p_permission text) returns boolean
    language sql stable security definer set search_path to 'public', 'auth', 'pg_temp' as $$
    select p_actor_user_id is not null
      and (coalesce(auth.role(),'')='service_role' or p_actor_user_id=auth.uid())
      and (exists(select 1 from public.admin_users au where au.user_id=p_actor_user_id and coalesce(au.is_active,true)
             and public.gridex_normalize_platform_role(au.role) in ('super_admin','platform_admin'))
        or public.gridex_has_permission(p_actor_user_id,p_permission)) $$;
  create function public.gridex_assert_contract_permission(p_actor_user_id uuid, p_permission text) returns void
    language plpgsql security definer set search_path to 'public', 'auth', 'pg_temp' as $$
    begin
      if not public.gridex_contract_actor_has_permission(p_actor_user_id,p_permission) then
        raise exception using errcode='42501',message='contract_permission_denied:'||coalesce(p_permission,'unknown');
      end if;
    end $$;
  -- Callers in the shapes the schema uses: one line, several lines, and p_actor_id.
  create function public.gridex_publish_contract_channel(p_company_id uuid, p_actor_user_id uuid, p_channel text) returns text
    language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
    begin
      perform public.gridex_assert_contract_permission(
        p_actor_user_id,
        'contracts.publish.'||lower(p_channel)
      );
      return 'published';
    end $$;
  create function public.gridex_close_contract_product(p_company_id uuid, p_actor_user_id uuid) returns text
    language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
    begin
      perform public.gridex_assert_contract_permission(p_actor_user_id,'contracts.close');
      perform public.gridex_assert_contract_permission(p_actor_user_id,'contracts.archive');
      return 'closed';
    end $$;
  create function public.gridex_create_internal_customer_contract_v1(p_company_id uuid, p_actor_id uuid) returns text
    language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
    begin
      PERFORM public.gridex_assert_contract_permission(p_actor_id, 'contracts.create');
      return 'created';
    end $$;
  -- No company argument: left on the two-argument gate.
  create function public.store_website_public_contract_snapshot(p_cache_key text, p_actor_user_id uuid) returns text
    language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
    begin
      perform public.gridex_assert_contract_permission(p_actor_user_id,'contracts.publish');
      return 'stored';
    end $$;
  insert into public.grants values
    ('${publisherA}', '${companyA}', 'contracts.publish.website'), ('${publisherA}', '${companyA}', 'contracts.close'),
    ('${publisherA}', '${companyA}', 'contracts.archive'), ('${publisherA}', '${companyA}', 'contracts.create'),
    ('${publisherA}', '${companyA}', 'contracts.publish'),
    ('${publisherB}', '${companyB}', 'contracts.publish.website'), ('${publisherB}', '${companyB}', 'contracts.create');
  insert into public.admin_users values ('${platform}', 'platform_admin', true);
`

let before: PGlite
let after: PGlite

beforeAll(async () => {
  before = new PGlite()
  await before.exec(base)
  after = new PGlite()
  await after.exec(base)
  await after.exec(readFileSync(MIGRATION, 'utf8'))
})
afterAll(async () => { await before.close(); await after.close() })

const call = (db: PGlite, sql: string, params: unknown[]) =>
  db.query<{ r: unknown }>(`select ${sql} as r`, params).then(result => result.rows[0]!.r)
const publish = (db: PGlite, company: string, actor: string) =>
  call(db, `public.gridex_publish_contract_channel($1::uuid,$2::uuid,'website')`, [company, actor])
const close = (db: PGlite, company: string, actor: string) =>
  call(db, 'public.gridex_close_contract_product($1::uuid,$2::uuid)', [company, actor])
const create = (db: PGlite, company: string, actor: string) =>
  call(db, 'public.gridex_create_internal_customer_contract_v1($1::uuid,$2::uuid)', [company, actor])
const DENIED = /contract_permission_denied/

describe('H20: contract permission bound to the company of the handling', () => {
  it('reproduces the gap: before the fix a permission in A opens commands in B', async () => {
    await expect(publish(before, companyB, publisherA)).resolves.toBe('published')
    await expect(close(before, companyB, publisherA)).resolves.toBe('closed')
  })

  it('refuses a permission from another company in every rebound caller shape', async () => {
    await expect(publish(after, companyB, publisherA)).rejects.toThrow(DENIED)
    await expect(close(after, companyB, publisherA)).rejects.toThrow(DENIED)
    await expect(create(after, companyB, publisherA)).rejects.toThrow(DENIED)
    await expect(publish(after, companyA, publisherB)).rejects.toThrow(DENIED)
  })

  it('keeps access in the company where the permission is held, and for platform admins', async () => {
    await expect(publish(after, companyA, publisherA)).resolves.toBe('published')
    await expect(close(after, companyA, publisherA)).resolves.toBe('closed')
    await expect(create(after, companyA, publisherA)).resolves.toBe('created')
    await expect(publish(after, companyB, publisherB)).resolves.toBe('published')
    await expect(create(after, companyB, publisherB)).resolves.toBe('created')
    await expect(publish(after, companyB, platform)).resolves.toBe('published')
  })

  it('the three-argument gate answers per company and refuses missing input', async () => {
    const gate = (actor: string | null, company: string | null, permission: string | null) =>
      call(after, 'public.gridex_contract_actor_has_permission($1::uuid,$2::uuid,$3::text)', [actor, company, permission])
    await expect(gate(publisherA, companyA, 'contracts.create')).resolves.toBe(true)
    await expect(gate(publisherA, companyB, 'contracts.create')).resolves.toBe(false)
    await expect(gate(publisherA, null, 'contracts.create')).resolves.toBe(false)
    await expect(gate(null, companyA, 'contracts.create')).resolves.toBe(false)
    await expect(gate(publisherA, companyA, null)).resolves.toBe(false)
  })

  it('rewrites only the company argument and leaves callers without a company on the old gate', async () => {
    const source = async (name: string) => (await after.query<{ s: string }>(
      `select prosrc s from pg_proc where proname = $1`, [name])).rows[0]!.s
    expect(await source('gridex_publish_contract_channel')).toMatch(/gridex_assert_contract_permission\(p_actor_user_id,p_company_id,\s*'contracts\.publish\.'/)
    expect(await source('gridex_close_contract_product')).toContain("gridex_assert_contract_permission(p_actor_user_id,p_company_id,'contracts.archive')")
    expect(await source('gridex_create_internal_customer_contract_v1')).toContain("gridex_assert_contract_permission(p_actor_id,p_company_id, 'contracts.create')")
    expect(await source('store_website_public_contract_snapshot')).toContain("gridex_assert_contract_permission(p_actor_user_id,'contracts.publish')")
    await expect(call(after, `public.store_website_public_contract_snapshot('k', $1::uuid)`, [publisherA])).resolves.toBe('stored')
  })

  it('can run again without changing anything', async () => {
    await expect(after.exec(readFileSync(MIGRATION, 'utf8'))).resolves.toBeDefined()
    await expect(publish(after, companyB, publisherA)).rejects.toThrow(DENIED)
  })
})
