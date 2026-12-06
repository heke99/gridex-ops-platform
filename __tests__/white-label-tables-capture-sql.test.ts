import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'

// Uppföljning av P11: white_label_platforms, white_label_platform_memberships,
// companies.white_label_platform_id och gridex_user_has_white_label_admin_membership(uuid)
// under versionsstyrning. Migrationen körs mot en minimal katalog med repo-förutsättningarna.
const capture = readFileSync('supabase/migrations/20261207400000_capture_white_label_tables.sql', 'utf8')

const TABLES = ['white_label_platforms', 'white_label_platform_memberships']
const PROD_ACL = '{postgres=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'
const FRESH_ACL = '{postgres=arwdDxtm/postgres,authenticated=arwd/postgres,service_role=arwdDxtm/postgres}'
const platformA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const platformB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const adminA = '11111111-1111-4111-8111-111111111111'
const viewerA = '22222222-2222-4222-8222-222222222222'
const adminB = '33333333-3333-4333-8333-333333333333'
const outsider = '44444444-4444-4444-8444-444444444444'
const companyA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

const base = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table public.companies (id uuid primary key, name text);
create table public.platform_table_classification (table_name text primary key, kind text not null, rationale text not null,
  null_company_meaning text, classified_at timestamptz not null default now(), classified_by text not null default 'migration');
create function public.gridex_user_is_platform_admin() returns boolean language sql stable as $$ select coalesce(current_setting('test.platform_admin', true), '') = 'on' $$;
grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on all functions in schema public, auth to authenticated, service_role;
insert into auth.users values ('${adminA}'), ('${viewerA}'), ('${adminB}'), ('${outsider}');
insert into public.companies values ('${companyA}', 'A');
`
const guardFunction = `
create function public.gridex_guard_company_white_label_platform() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('gridex.white_label_assignment', true), '') <> 'on'
     and not public.gridex_user_is_platform_admin() then
    raise exception 'white_label_assignment_requires_superadmin_rpc';
  end if;
  return new;
end $$;
`
const seed = `
insert into public.white_label_platforms (id, name, slug) values ('${platformA}', 'A', 'a'), ('${platformB}', 'B', 'b');
insert into public.white_label_platform_memberships (white_label_platform_id, user_id, membership_role) values
  ('${platformA}', '${adminA}', 'admin'), ('${platformA}', '${viewerA}', 'viewer'), ('${platformB}', '${adminB}', 'owner');
`

const open: PGlite[] = []
afterEach(async () => { while (open.length) await open.pop()!.close() })
async function db(sql = '') {
  const pg = new PGlite()
  open.push(pg)
  await pg.exec(base + sql)
  return pg
}
async function catalog(pg: PGlite) {
  const r = await pg.query<{ snap: unknown }>(`select jsonb_build_object(
    'rel', (select jsonb_agg(jsonb_build_array(c.oid, c.relname, c.relacl::text, c.relrowsecurity) order by c.relname) from pg_class c where c.relnamespace='public'::regnamespace),
    'att', (select jsonb_agg(jsonb_build_array(a.attrelid, a.attname) order by a.attrelid, a.attnum) from pg_attribute a where a.attrelid = 'public.companies'::regclass and a.attnum > 0),
    'con', (select jsonb_agg(jsonb_build_array(k.oid, k.conname) order by k.oid) from pg_constraint k where k.connamespace='public'::regnamespace),
    'pol', (select jsonb_agg(jsonb_build_array(p.oid, p.polname) order by p.oid) from pg_policy p),
    'trg', (select jsonb_agg(jsonb_build_array(t.oid, t.tgname) order by t.oid) from pg_trigger t where not t.tgisinternal),
    'fn', (select jsonb_agg(jsonb_build_array(p.oid, p.proname, p.proacl::text) order by p.oid) from pg_proc p where p.pronamespace='public'::regnamespace),
    'cls', (select jsonb_agg(to_jsonb(x) order by x.table_name) from public.platform_table_classification x)) as snap`)
  return r.rows[0].snap
}
async function acl(pg: PGlite, table: string) {
  return (await pg.query<{ acl: string }>(`select relacl::text as acl from pg_class where oid = to_regclass($1)`, [`public.${table}`])).rows[0]?.acl
}
async function as<T>(pg: PGlite, uid: string, sql: string, admin = false) {
  await pg.exec(`select set_config('test.uid', '${uid}', false), set_config('test.platform_admin', '${admin ? 'on' : ''}', false); set role authenticated`)
  try {
    return (await pg.query<T>(sql)).rows
  } finally {
    await pg.exec('reset role')
  }
}

describe('white-label tables capture', { timeout: 30_000 }, () => {
  it('fresh install creates tables, column, helper and classification and is idempotent', async () => {
    const pg = await db(guardFunction)
    await pg.exec(capture)
    for (const table of TABLES) expect(await acl(pg, table)).toBe(FRESH_ACL)
    const cls = await pg.query<{ table_name: string; kind: string }>(
      `select table_name, kind from public.platform_table_classification order by 1`)
    expect(cls.rows).toEqual([
      { table_name: 'white_label_platform_memberships', kind: 'platform_shared' },
      { table_name: 'white_label_platforms', kind: 'platform_shared' },
    ])
    const trg = await pg.query(`select 1 from pg_trigger where tgname = 'gridex_guard_company_white_label_platform'`)
    expect(trg.rows).toHaveLength(1)
    const fnAcl = await pg.query<{ anon: boolean; auth: boolean }>(`select
      has_function_privilege('anon', 'public.gridex_user_has_white_label_admin_membership(uuid)', 'EXECUTE') as anon,
      has_function_privilege('authenticated', 'public.gridex_user_has_white_label_admin_membership(uuid)', 'EXECUTE') as auth`)
    expect(fnAcl.rows[0]).toEqual({ anon: false, auth: true })
    const before = await catalog(pg)
    await pg.exec(capture)
    expect(await catalog(pg)).toEqual(before)
  })

  it('skips the company guard trigger when its function is absent', async () => {
    const pg = await db()
    await pg.exec(capture)
    const trg = await pg.query(`select 1 from pg_trigger where tgname = 'gridex_guard_company_white_label_platform'`)
    expect(trg.rows).toHaveLength(0)
  })

  it('is a catalog no-op on a production-shaped install (production ACL)', async () => {
    const pg = await db(guardFunction)
    await pg.exec(capture)
    for (const table of TABLES) await pg.exec(`grant all on table public.${table} to authenticated`)
    for (const table of TABLES) expect(await acl(pg, table)).toBe(PROD_ACL)
    const before = await catalog(pg)
    await pg.exec(capture)
    expect(await catalog(pg)).toEqual(before)
  })

  it.each([
    'alter table public.white_label_platforms drop constraint white_label_platforms_status_check',
    'alter table public.white_label_platform_memberships add column extra text',
    'create policy extra_read on public.white_label_platforms for select to authenticated using (true)',
    'drop index public.white_label_platform_memberships_user_idx',
  ])('aborts instead of overwriting a drifted table: %s', async drift => {
    const pg = await db()
    await pg.exec(capture)
    await pg.exec(drift)
    await expect(pg.exec(capture)).rejects.toThrow(/white_label_capture_definition_mismatch/)
  }, 30_000)

  it('rejects broader grants, a widened helper and a drifted company column', async () => {
    const pg = await db()
    await pg.exec(capture)
    await pg.exec('grant select on table public.white_label_platforms to anon')
    await expect(pg.exec(capture)).rejects.toThrow(/white_label_capture_acl_mismatch/)

    const pg2 = await db()
    await pg2.exec(capture)
    await pg2.exec('grant execute on function public.gridex_user_has_white_label_admin_membership(uuid) to anon')
    await expect(pg2.exec(capture)).rejects.toThrow(/white_label_capture_helper_mismatch/)

    const pg3 = await db()
    await pg3.exec(capture)
    await pg3.exec('drop index public.companies_white_label_platform_idx; create index companies_white_label_platform_idx on public.companies (white_label_platform_id, id)')
    await expect(pg3.exec(capture)).rejects.toThrow(/white_label_capture_company_column_mismatch/)
  })

  it('fails closed when a prerequisite is missing', async () => {
    const pg = await db('drop function public.gridex_user_is_platform_admin()')
    await expect(pg.exec(capture)).rejects.toThrow(/white_label_capture_prerequisites_missing/)
  })

  it('keeps platform reads inside the reader own platform', async () => {
    const pg = await db()
    await pg.exec(capture + seed)
    const sql = 'select id from public.white_label_platforms order by id'
    expect(await as(pg, outsider, sql)).toEqual([])
    expect(await as(pg, viewerA, sql)).toEqual([{ id: platformA }])
    expect(await as(pg, adminB, sql)).toEqual([{ id: platformB }])
    expect(await as(pg, outsider, sql, true)).toHaveLength(2)
    await pg.exec(`update public.white_label_platform_memberships set status = 'disabled' where user_id = '${viewerA}'`)
    expect(await as(pg, viewerA, sql)).toEqual([])
  })

  it('shows memberships only to self, same-platform owner/admin or platform admin', async () => {
    const pg = await db()
    await pg.exec(capture + seed)
    const sql = 'select user_id from public.white_label_platform_memberships order by user_id'
    expect(await as(pg, outsider, sql)).toEqual([])
    expect(await as(pg, viewerA, sql)).toEqual([{ user_id: viewerA }])
    expect(await as(pg, adminA, sql)).toEqual([{ user_id: adminA }, { user_id: viewerA }])
    expect(await as(pg, adminB, sql)).toEqual([{ user_id: adminB }])
    expect(await as(pg, outsider, sql, true)).toHaveLength(3)
  })

  it('denies writes to anyone but a platform admin', async () => {
    const pg = await db()
    await pg.exec(capture + seed)
    await expect(as(pg, adminA, `insert into public.white_label_platforms (name) values ('X')`))
      .rejects.toThrow(/row-level security/)
    await expect(as(pg, adminA, `insert into public.white_label_platform_memberships (white_label_platform_id, user_id) values ('${platformA}', '${outsider}')`))
      .rejects.toThrow(/row-level security/)
    expect(await as(pg, adminA, `update public.white_label_platforms set name = 'hijack' returning id`)).toEqual([])
    expect(await as(pg, adminA, `delete from public.white_label_platform_memberships returning id`)).toEqual([])
    expect(await as(pg, outsider, `insert into public.white_label_platforms (name) values ('X') returning name`, true))
      .toEqual([{ name: 'X' }])
    await pg.exec('set role anon')
    await expect(pg.query('select 1 from public.white_label_platforms')).rejects.toThrow(/permission denied/)
    await pg.exec('reset role')
  })

  it('keeps the company link guarded and nulls it when a platform goes away', async () => {
    const pg = await db(guardFunction)
    await pg.exec(capture + seed)
    await expect(pg.exec(`update public.companies set white_label_platform_id = '${platformA}'`))
      .rejects.toThrow(/white_label_assignment_requires_superadmin_rpc/)
    await pg.exec(`begin; select set_config('gridex.white_label_assignment', 'on', true);
      update public.companies set white_label_platform_id = '${platformA}'; commit`)
    // Superadmin removes the platform; the FK cascade (ON DELETE SET NULL) passes the guard.
    await pg.exec(`select set_config('test.platform_admin', 'on', false);
      delete from public.white_label_platforms where id = '${platformA}'`)
    const r = await pg.query<{ wl: string | null }>(`select white_label_platform_id as wl from public.companies`)
    expect(r.rows).toEqual([{ wl: null }])
  })
})
